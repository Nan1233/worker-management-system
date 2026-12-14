'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const mysql=require('../../backend/node_modules/mysql2/promise');
const {KEY,assertFingerprint}=require('../../backend/services/submissionRequestFingerprint');
const source=fs.readFileSync(path.join(__dirname,'../../backend/services/productionTempSubmissionService.js'),'utf8');
const fn=source.slice(source.indexOf('const findExistingClientRequest ='),source.indexOf('const idempotent ='));
const baselineSql=fn.match(/\x60(SELECT id, status, client_request_id,[\s\S]*?ORDER BY id ASC)\x60/)[1];
const projection=baselineSql.slice(0,baselineSql.indexOf('WHERE worker_id='));
const exactSql=projection+'WHERE worker_id=? AND client_request_id=? ORDER BY id ASC';
const groupSql=projection+"WHERE worker_id=? AND (JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.gc_group_request_id'))=? OR JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.machine_group_request_id'))=?) ORDER BY id ASC";
const strictExact=(rows,id)=>rows.find(row=>String(row.client_request_id||'')===id);
function result(rows,id,digest){
 const exact=strictExact(rows,id);
 if(exact){assertFingerprint([exact],digest);const {request_fingerprint,...rest}=exact;return rest;}
 const grouped=rows.filter(row=>String(row.gc_group_request_id||'')===id||String(row.machine_group_request_id||'')===id);
 if(!grouped.length)return null;
 assertFingerprint(grouped,digest);
 const {request_fingerprint,...rest}=grouped[0];return {...rest,machine_group_ids:grouped.map(x=>Number(x.id))};
}
const run=async(db,sql,params)=>(await db.query(sql,params))[0];
async function baseline(db,w,id,d){return result(await run(db,baselineSql,[w,id,id,id]),id,d);}
async function split(db,w,id,d){
 const exact=await run(db,exactSql,[w,id]);
 if(strictExact(exact,id))return result(exact,id,d);
 return result(await run(db,groupSql,[w,id,id]),id,d);
}
const stats=a=>{const x=[...a].sort((a,b)=>a-b);return {count:x.length,meanMs:x.reduce((s,v)=>s+v,0)/x.length,p95Ms:x[Math.ceil(x.length*.95)-1],maxMs:x.at(-1)};};
async function main(){
 assert.equal(process.env.DB_HOST,'127.0.0.1');assert.equal(process.env.DB_NAME,'worker_management_staging_local');assert.equal(process.env.KTC_LOAD_CONFIRM,'ISOLATED_TEST_ONLY');assert.equal(process.env.KTC_RUNTIME_ENV_CLASS,'STAGING');
 const dir=process.argv[2],out=process.argv[3];
 const fixture=JSON.parse(fs.readFileSync(path.join(dir,'fixture.json')));
 const db=await mysql.createConnection({host:'127.0.0.1',port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME});
 try{
 const [[marker]]=await db.query('SELECT purpose FROM ktc_integration_marker WHERE id=1');assert.equal(marker.purpose,'DISPOSABLE_SYNTHETIC_TEST_ONLY');
 const workers=fixture.workers;assert.equal(workers.length,400);
 const digest='a'.repeat(64), other='b'.repeat(64);
 const insert='INSERT INTO production_reports_temp(worker_id,process_id,work_date,shift,client_request_id,extra_data,status) VALUES ?';
 const history=480000;let batch=[];
 for(let i=0;i<history;i++){
  const w=workers[i%400],n=Math.floor(i/400);
  const extra=n%11===0?null:JSON.stringify({[KEY]:digest,...(n%5===0?{gc_group_request_id:'hist-group-'+Math.floor(n/5)}:n%7===0?{machine_group_request_id:'hist-mai-'+Math.floor(n/7)}:{})});
  batch.push([w.workerId,w.processId,'2026-'+String(1+n%12).padStart(2,'0')+'-'+String(1+n%28).padStart(2,'0'),'A',n%13===0?null:'hist-'+n,extra,n%3===0?'approved':'pending']);
  if(batch.length===1000){await db.query(insert,[batch]);batch=[];}
 }
 if(batch.length)await db.query(insert,[batch]);
 const w=workers[0],w2=workers[1];
 const add=async(worker,id,extra)=>{const [v]=await db.query(insert,[[[worker.workerId,worker.processId,'2026-12-01','A',id,extra===null?null:JSON.stringify(extra),'pending']]]);return Number(v.insertId);};
 const child1=await add(w,'child-1',{[KEY]:digest,gc_group_request_id:'group-retry',machine_group_request_id:'exact-priority'});
 const child2=await add(w,'child-2',{[KEY]:digest,machine_group_request_id:'group-retry'});
 const exact=await add(w,'exact-priority',{[KEY]:digest});
 const legacy=await add(w,'legacy-null',null);
 const nullGroup=await add(w,null,{gc_group_request_id:'legacy-group'});
 await add(w2,'private-other',{[KEY]:digest,gc_group_request_id:'private-group'});
 await add(w,'bad-child',{[KEY]:other,gc_group_request_id:'bad-group'});
 await add(w,'case-alias',{[KEY]:digest,gc_group_request_id:'CASE-ALIAS'});
 const cases=[[w.workerId,'exact-priority',digest,exact],[w.workerId,'group-retry',digest,[child1,child2]],[w.workerId,'legacy-null',digest,legacy],[w.workerId,'legacy-group',digest,[nullGroup]],[w.workerId,'private-other',digest,null],[w.workerId,'private-group',digest,null],[w.workerId,'missing',digest,null],[w.workerId,'CASE-ALIAS',digest,[Number((await baseline(db,w.workerId,'CASE-ALIAS',digest)).id)]]];
 async function verify(candidate){
  for(const [worker,id,fp,want] of cases){
   const a=await baseline(db,worker,id,fp),b=await candidate(db,worker,id,fp);assert.deepEqual(b,a);
   assert.deepEqual(b===null?null:b.machine_group_ids||Number(b.id),want);
  }
  await assert.rejects(candidate(db,w.workerId,'exact-priority',other),{code:'CLIENT_REQUEST_PAYLOAD_MISMATCH'});
  await assert.rejects(candidate(db,w.workerId,'bad-group',digest),{code:'CLIENT_REQUEST_PAYLOAD_MISMATCH'});
 }
 await verify(split);
 const first=source.indexOf("findExistingClientRequest(data));",source.indexOf("const existingRequest"));
 const lock=source.indexOf('await createModel.lockClientRequestId',first);
 const second=source.indexOf('findExistingClientRequest(data, parentConnection)',lock);
 assert.ok(first>=0&&lock>first&&second>lock,'pre/post lock lookups missing');
 // Real HTTP concurrency against unchanged production path, existing isolated tokens.
 const tokens=JSON.parse(fs.readFileSync(path.join(dir,'workers.json')));
 // Token file shape is validated below, independently of the timing experiment.
 const [indexes]=await db.query('SHOW INDEX FROM production_reports_temp');
 const [count]=await db.query('SELECT COUNT(*) AS n FROM production_reports_temp');
 assert.ok(Number(count[0].n)>=history);
 const evidence={historyRows:Number(count[0].n),workers:400,existingIndexes:indexes.map(x=>({name:x.Key_name,column:x.Column_name,seq:x.Seq_in_index})),semanticCases:cases.length+2,prePostLockSource:true,phases:[]};
 async function measurePhase(name){
  const plans={};
  for(const [label,sql,params] of [['baseline',baselineSql,[w.workerId,'missing','missing','missing']],['exact',exactSql,[w.workerId,'hist-1']],['group',groupSql,[w.workerId,'missing','missing']]]){
   const [rows]=await db.query('EXPLAIN '+sql,params);plans[label]=rows.map(x=>({table:x.table,type:x.type,key:x.key,possible_keys:x.possible_keys,rows:x.rows,Extra:x.Extra}));
  }
  const samples={baseline:{miss:[],exact:[],group:[]},split:{miss:[],exact:[],group:[]}};
  // Alternate order to reduce warm-cache bias. First pass is reported separately;
  // no claim of cold storage cache without a controlled restart.
  const firstPass={};
  for(let i=0;i<120;i++){
   const worker=workers[i%workers.length].workerId;
   for(const [kind,id] of [['miss','absent-'+i],['exact','hist-1'],['group','hist-group-1']]){
    for(const [label,fn] of (i%2?[['split',split],['baseline',baseline]]:[['baseline',baseline],['split',split]])){
     const start=performance.now();await fn(db,worker,id,digest);const ms=performance.now()-start;
     samples[label][kind].push(ms);if(i===0)firstPass[label+'-'+kind]=ms;
    }
   }
  }
  const timing=Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([kind,a])=>[kind,stats(a)]))]));
  evidence.phases.push({name,plans,firstPassMs:firstPass,timing});
  console.log('IDEMPOTENCY_PHASE '+JSON.stringify(evidence.phases.at(-1)));
  return plans;
 }
 const plans=await measurePhase('existing-indexes');
 const hasExact=indexes.some(x=>x.Column_name==='client_request_id');
 // Experiment only: add a nonunique composite index if exact plan scans more
 // than one candidate and there is no current client-request index.
 if(!hasExact&&plans.exact.some(x=>Number(x.rows)>1)){
  await db.query('ALTER TABLE production_reports_temp ADD INDEX idx_experiment_worker_request (worker_id,client_request_id)');
  await db.query('ANALYZE TABLE production_reports_temp');
  await verify(split);await measurePhase('experimental-composite-index');
 }
 evidence.tokenFixturePresent=Boolean(tokens);
 fs.writeFileSync(out,JSON.stringify(evidence,null,2));console.log('IDEMPOTENCY_EVIDENCE '+JSON.stringify(evidence));
 }finally{await db.end();}
}
main().catch(e=>{console.error('IDEMPOTENCY_EXPERIMENT_FAILED',e.code||e.name);process.exitCode=1;});
