'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const p=require('../utils/submitProfiler');
const env={NODE_ENV:'test',KTC_SUBMIT_PROFILE:'1',KTC_LOAD_CONFIRM:'ISOLATED_TEST_ONLY',KTC_RUNTIME_ENV_CLASS:'STAGING',DB_HOST:'127.0.0.1',DB_NAME:'worker_management_staging_local'};
test('guard, isolation, error propagation, bounded names and concurrent requests',async()=>{
 assert.equal(p.enabled(env),true);
 for(const key of Object.keys(env))assert.equal(p.enabled({...env,[key]:'unsafe'}),false);
 assert.equal(p.enabled({...env,KTC_CLOUDFLARE_WORKER:'true'}),false);
 const old={...process.env};const original=console.log;const logs=[];
 try{
 Object.assign(process.env,env);console.log=(line)=>logs.push(line);
 const run=(n,off=false)=>new Promise((resolve,reject)=>{
  const res=new EventEmitter();res.statusCode=n===0?503:201;res.json=x=>x;res.writableFinished=true;
  const req={method:'POST',originalUrl:off?'/other':'/api/production-temp',headers:{authorization:'PRIVATE_TOKEN'}};
  p.middleware(req,res,async()=>{try{
   assert.equal(p.active(),!off);
   await p.measure('session',async()=>{await new Promise(r=>setImmediate(r));});
   for(let i=0;i<n%4+1;i++)p.measure('sql',()=>42);
   await p.measure('authorization_query',async()=>{await new Promise(r=>setImmediate(r));});
   p.count('cache_hit');p.count('PRIVATE_TOKEN');
   assert.throws(()=>p.measure('jwt',()=>{throw Error('PRIVATE_PASSWORD');}),/PRIVATE_PASSWORD/);
   assert.deepEqual(res.json({ok:true}),{ok:true});
   res.emit('finish');res.emit('close');assert.equal(p.active(),false);resolve();
  }catch(e){reject(e);}});
 });
 await Promise.all(Array.from({length:100},(_,i)=>run(i)));
 await run(1,true);
 assert.equal(logs.length,100);
 for(const line of logs){assert.doesNotMatch(line,/PRIVATE/);const d=JSON.parse(line.slice('KTC_SUBMIT_PROFILE '.length));assert.equal(d.metrics.session.count,1);assert.equal(d.metrics.authorization_query.count,1);assert.ok(d.metrics.authorization_query.ms>=0);assert.equal(d.metrics.jwt.count,1);assert.equal(d.metrics.serialization.count,1);assert.ok(d.metrics.sql.count>=1&&d.metrics.sql.count<=4);assert.ok(d.totalMs>=0);}
 assert.equal(logs.filter(x=>JSON.parse(x.slice('KTC_SUBMIT_PROFILE '.length)).status===503).length,1);
 assert.equal(p.active(),false);
 }finally{console.log=original;for(const key of Object.keys(env)){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}}
});
