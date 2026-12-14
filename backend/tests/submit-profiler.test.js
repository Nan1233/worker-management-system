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

test('pool lease measures wait, SQL and hold once across reuse, transaction and exception',async()=>{
 const old={...process.env},original=console.log,logs=[];
 try{
 Object.assign(process.env,env);console.log=x=>logs.push(x);
 let busy=false,releases=0;
 const conn={query(sql,cb){setImmediate(()=>cb(sql==='FAIL'?Error('synthetic failure'):null,[{value:42}]));},release(){assert.equal(busy,true);busy=false;releases++;},destroy(){this.release();}};
 const pool={getConnection(cb){setImmediate(()=>{assert.equal(busy,false);busy=true;cb(null,conn);});}};
 p.instrumentPool(pool);
 const res=new EventEmitter();res.statusCode=201;res.writableFinished=true;res.json=x=>x;
 await new Promise((resolve,reject)=>p.middleware({method:'POST',url:'/api/production-temp'},res,async()=>{
 try{
 const acquire=()=>new Promise((ok,no)=>pool.getConnection((e,c)=>e?no(e):ok(c)));
 const query=(c,sql)=>new Promise((ok,no)=>c.query(sql,(e,rows)=>e?no(e):ok(rows)));
 await p.within('authorization',async()=>{const c=await acquire();try{assert.deepEqual(await query(c,'SELECT'),[{value:42}]);}finally{c.release();}});
 await p.within('report_persistence',async()=>{const c=await acquire();try{await p.measure('transaction',async()=>{await query(c,'BEGIN');await p.within('audit',()=>query(c,'INSERT'));await query(c,'ROLLBACK');});}finally{c.release();}});
 await p.within('master_data',async()=>{const c=await acquire();try{await assert.rejects(query(c,'FAIL'),/synthetic failure/);}finally{c.destroy();}});
 assert.equal(busy,false);assert.equal(releases,3);res.emit('finish');resolve();
 }catch(e){reject(e);}
 }));
 const d=JSON.parse(logs[0].slice('KTC_SUBMIT_PROFILE '.length));
 assert.equal(d.metrics.connection_wait.count,3);assert.equal(d.metrics.connection_hold.count,3);assert.equal(d.metrics.sql.count,5);assert.equal(d.metrics.transaction.count,1);
 assert.equal(d.groups.authorization.pool_wait_ms.count,1);assert.equal(d.groups.authorization.connection_hold_ms.count,1);assert.equal(d.groups.audit.query_execution_ms.count,1);
 assert.equal(d.groups.report_persistence.connection_hold_ms.count,1);assert.equal(d.groups.master_data.connection_hold_ms.count,1);
 for(const g of Object.values(d.groups))for(const v of Object.values(g))assert.ok(v.ms>=0);
 assert.doesNotMatch(logs[0],/SELECT|INSERT|synthetic failure/);
 }finally{console.log=original;for(const key of Object.keys(env)){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}}
});
