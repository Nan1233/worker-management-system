'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
const {performance}=require('node:perf_hooks');
const mysql=require('../../backend/node_modules/mysql2/promise');
const {assertActiveAccessSession}=require('../../backend/services/refreshSessionService');
const sql=fs.readFileSync(require('node:path').join(__dirname,'../../backend/services/refreshSessionService.js'),'utf8').match(/SELECT id FROM user_sessions[\s\S]*?LIMIT 1/)[0];
async function main(){
 assert.equal(process.env.DB_HOST,'127.0.0.1');assert.equal(process.env.DB_NAME,'worker_management_staging_local');assert.equal(process.env.KTC_LOAD_CONFIRM,'ISOLATED_TEST_ONLY');assert.equal(process.env.KTC_RUNTIME_ENV_CLASS,'STAGING');assert.equal(process.env.NODE_ENV,'test');
 const config={host:'127.0.0.1',port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME};
 const db=await mysql.createConnection(config),other=await mysql.createConnection(config);
 try{
 const [[marker]]=await db.query('SELECT purpose FROM ktc_integration_marker WHERE id=1');assert.equal(marker.purpose,'DISPOSABLE_SYNTHETIC_TEST_ONLY');
 const [users]=await db.query("SELECT id FROM users WHERE role='worker' ORDER BY id LIMIT 400");assert.equal(users.length,400);
 // Run 49260807765: the covering index reduced estimated historical rows
 // from 20 to 10 but worsened historical mean/P95 and all measured P95s.
 // Keep the existing schema and never install the rejected index during CI.
 // The original experiment remains reproducible by an explicit manual run.
 const compare=process.env.KTC_SESSION_INDEX_EXPERIMENT==='1';
 const families=users.map(()=>crypto.randomUUID());
 const insert='INSERT INTO user_sessions(user_id,family_id,expires_at,revoked_at,consumed_at) VALUES ?';
 const batch=[];
 if(compare)for(let i=0;i<400;i++){
  for(let j=0;j<300;j++){batch.push([users[i].id,j%10===0?families[i]:crypto.randomUUID(),'2099-01-01',j%3===0?'2026-01-01':null,j%3===1?'2026-01-01':null]);if(batch.length===1000){await db.query(insert,[batch]);batch.length=0;}}
 }
 if(batch.length)await db.query(insert,[batch]);
 const id=users[0].id,active=crypto.randomUUID(),expired=crypto.randomUUID(),consumed=crypto.randomUUID(),revoked=crypto.randomUUID();
 await db.query(insert,[[[id,active,'2099-01-01',null,null],[id,expired,'2000-01-01',null,null],[id,consumed,'2099-01-01',null,'2026-01-01'],[id,revoked,'2099-01-01','2026-01-01',null]]]);
 const check=(u,f,executor=db)=>assertActiveAccessSession(u,f,{executor});
 async function verify(){
  assert.equal(await check(id,active),true);
  assert.equal(await check(users[1].id,active),false);
  for(const f of [expired,consumed,revoked,crypto.randomUUID()])assert.equal(await check(id,f),false);
  assert.equal(await check(id,'invalid'),false);
  await other.query('UPDATE user_sessions SET revoked_at=NOW() WHERE user_id=? AND family_id=?',[id,active]);
  assert.equal(await check(id,active),false);
  await other.query('UPDATE user_sessions SET revoked_at=NULL WHERE user_id=? AND family_id=?',[id,active]);
  assert.equal(await check(id,active),true);
 }
 const [indexes]=await db.query('SHOW INDEX FROM user_sessions');
 const evidence={historyRows:compare?120000:0,users:400,mode:compare?'explicit-index-experiment':'focused-session-regression',indexes:indexes.map(x=>({name:x.Key_name,column:x.Column_name,seq:x.Seq_in_index})),phases:[]};
 async function phase(name){
  await verify();
  const plans={};
  for(const [label,params] of [['active',[id,active]],['history',[id,families[0]]],['miss',[id,expired]]]){
   const [rows]=await db.query('EXPLAIN '+sql,params);plans[label]=rows.map(x=>({key:x.key,rows:x.rows,type:x.type,Extra:x.Extra}));
  }
  const samples={active:[],history:[],miss:[]};
  for(let i=0;i<400;i++){
   for(const [label,u,f] of [['active',id,active],['history',users[i].id,families[i]],['miss',id,expired]]){
    const start=performance.now();await check(u,f);samples[label].push(performance.now()-start);
   }
  }
  const timings=Object.fromEntries(Object.entries(samples).map(([k,a])=>{a.sort((x,y)=>x-y);return [k,{count:a.length,meanMs:a.reduce((x,y)=>x+y,0)/a.length,p95Ms:a[Math.ceil(a.length*.95)-1],maxMs:a.at(-1)}];}));
  const result={name,plans,timings,revocationAcrossConnections:true};evidence.phases.push(result);console.log('SESSION_INDEX_PHASE '+JSON.stringify(result));
 }
 if(compare){
  await db.query('ANALYZE TABLE user_sessions');
  await phase('existing-indexes');
  await db.query('ALTER TABLE user_sessions ADD INDEX idx_experiment_access_session (user_id,family_id,revoked_at,consumed_at,expires_at)');
  await db.query('ANALYZE TABLE user_sessions');
  await phase('experimental-covering-index');
 }else{
  assert.ok(!indexes.some(x=>x.Key_name==='idx_experiment_access_session'),'rejected index must not enter the canonical schema');
  await verify();
  evidence.regression={active:true,expiredDenied:true,consumedDenied:true,revokedDenied:true,unknownDenied:true,invalidDenied:true,otherUserDenied:true,revocationAcrossConnections:true};
  console.log('SESSION_REGRESSION '+JSON.stringify(evidence.regression));
 }
 fs.writeFileSync(process.argv[2],JSON.stringify(evidence,null,2));
 }finally{await Promise.all([db.end(),other.end()]);}
}
main().catch(e=>{console.error('SESSION_INDEX_EXPERIMENT_FAILED',e.code||e.name);process.exitCode=1;});
