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
 assert.equal(d.sqlFingerprints.length,5);
 assert.deepEqual(d.sqlFingerprints.map(x=>x[1]),['authorization','report_persistence','audit','report_persistence','master_data']);
 assert.ok(d.sqlFingerprints.every(x=>/^[a-f0-9]{64}$/.test(x[0])&&x[2]>=0));
 assert.equal(d.sqlFingerprintDropped,0);
 assert.equal(d.sqlFingerprintComputations.hits,2);
 assert.equal(d.sqlFingerprintComputations.misses,3);
 assert.doesNotMatch(logs[0],/SELECT|INSERT|synthetic failure/);
 }finally{console.log=original;for(const key of Object.keys(env)){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}}
});

test('SQL fingerprint is stable across literals and whitespace, never exposes bind values',()=>{
 const a=p.sqlFingerprint("SELECT id FROM workers WHERE code = 'PRIVATE_123' AND n=17 /* PRIVATE_COMMENT */");
 const b=p.sqlFingerprint("select id from workers where code=? and n = 999");
 assert.equal(a,b);
 assert.match(a,/^[a-f0-9]{64}$/);
 assert.notEqual(a,p.sqlFingerprint("SELECT name FROM workers WHERE code=? AND n=?"));
 assert.equal(p.sqlFingerprint({sql:"SELECT ?",values:['PRIVATE_SECRET']}),p.sqlFingerprint("select ?"));
 assert.equal(p.sqlFingerprint(null),'unknown');
});
test('disabled profiler leaves driver methods untouched',()=>{
 const old=process.env.KTC_SUBMIT_PROFILE;
 try{
 process.env.KTC_SUBMIT_PROFILE='0';
 const getConnection=()=>{};
 const pool={getConnection};
 p.instrumentPool(pool);
 assert.equal(pool.getConnection,getConnection);
 const res=new EventEmitter(),json=x=>x;res.json=json;
 p.middleware({method:'POST',url:'/api/production-temp'},res,()=>assert.equal(p.active(),false));
 assert.equal(res.json,json);assert.equal(res.listenerCount('finish'),0);
 }finally{if(old===undefined)delete process.env.KTC_SUBMIT_PROFILE;else process.env.KTC_SUBMIT_PROFILE=old;}
});
test('fingerprint aggregation uses execution samples, global denominator, top ten and safe groups',()=>{
 const {summarizeFingerprints}=require('../../scripts/zero-cost/summarize-submit-profile.cjs');
 const a=p.sqlFingerprint('SELECT id FROM workers'),b=p.sqlFingerprint('SELECT id FROM machines');
 const records=[{sqlFingerprints:[[a,'authorization',1],[a,'audit',9],[b,'master_data',2]]},{sqlFingerprints:[[a,'authorization',5],['PRIVATE_SECRET','audit',999],[b,'PRIVATE_GROUP',999]],sqlFingerprintDropped:1}];
 const result=summarizeFingerprints(records);
 assert.equal(result.count,4);assert.equal(result.totalMs,17);assert.equal(result.distinct,2);
 assert.equal(result.dropped,1);assert.equal(result.invalid,2);
 assert.deepEqual(result.top10[0],{fingerprint:a,count:3,totalMs:15,averageMs:5,p95Ms:9,maxMs:9,sharePercent:100*15/17,groups:[{group:'audit',count:1,totalMs:9},{group:'authorization',count:2,totalMs:6}]});
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);
 const many=summarizeFingerprints([{sqlFingerprints:Array.from({length:12},(_,i)=>[p.sqlFingerprint('SELECT column_'+String.fromCharCode(97+i)+' FROM workers'),'other',i+1])}]);
 assert.equal(many.top10.length,10);assert.equal(many.distinct,12);assert.equal(many.top10[0].maxMs,12);
 assert.equal(summarizeFingerprints([{}]).count,0);
});


test('fixed SQL template reuse preserves legacy digest and never retains runtime SQL',()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const source=fs.readFileSync(require.resolve('../utils/submitProfiler'),'utf8');
 const sandbox={require,module:{exports:{}},process,console};
 vm.runInNewContext(source+'\nmodule.exports.inspect=()=>({trustedTemplates,trustedFingerprints,computeFingerprint});',sandbox);
 const q=sandbox.module.exports, {trustedTemplates, trustedFingerprints,computeFingerprint}=q.inspect();
 const size=trustedFingerprints.size;
 assert.ok(size>=4&&size<=64);
 for(const sql of trustedTemplates){assert.equal(q.sqlFingerprint(sql),computeFingerprint(sql));assert.equal(q.sqlFingerprint({sql,values:['PRIVATE_BIND']}),computeFingerprint(sql));}
 for(let i=0;i<5000;i++){const sql="SELECT 'PRIVATE_"+i+"' /* PRIVATE_COMMENT */";assert.equal(q.sqlFingerprint(sql),computeFingerprint(sql));}
 assert.equal(trustedFingerprints.size,size);
 assert.doesNotMatch(JSON.stringify([...trustedFingerprints]),/PRIVATE_/);
 assert.equal(q.sqlFingerprint(null),'unknown');
});


test('burst fingerprint computation aggregation excludes preflight, reports coverage and never forwards private fields',()=>{
 const {summarizeFingerprintComputations:sum}=require('../../scripts/zero-cost/summarize-submit-profile.cjs');
 const pre={sqlFingerprintComputations:{hits:999,misses:999}};
 const records=[pre,...Array.from({length:400},()=>({sqlFingerprintComputations:{hits:4,misses:18,PRIVATE_TOKEN:'PRIVATE_VALUE'}}))];
 assert.deepEqual(sum(records.slice(1)),{expectedRequests:400,records:400,observedRequests:400,missingRequests:0,invalidRequests:0,complete:true,hits:1600,misses:7200,attempts:8800,avoidedRegexSha256:1600,hitRatePercent:100*1600/8800});
 const malformed=[{},null,{sqlFingerprintComputations:null},...[-1,1.5,Infinity,NaN,'2',Number.MAX_SAFE_INTEGER].map(hits=>({sqlFingerprintComputations:{hits,misses:2}})),{sqlFingerprintComputations:{hits:2,misses:3,PRIVATE_TOKEN:'PRIVATE_VALUE'}},{sqlFingerprintComputations:[]},{sqlFingerprintComputations:{hits:1}}];
 const d=sum(malformed);
 assert.equal(d.missingRequests,2);assert.equal(d.invalidRequests,9);assert.equal(d.observedRequests,1);assert.equal(d.hits,2);assert.equal(d.misses,3);assert.equal(d.complete,false);assert.equal(d.hitRatePercent,40);assert.doesNotMatch(JSON.stringify(d),/PRIVATE/);
 assert.equal(sum([]).hitRatePercent,null);assert.equal(sum([{sqlFingerprintComputations:{hits:0,misses:0}}],1).complete,true);
 assert.equal(sum(records).complete,false);
});


test('diagnostic trace preserves issue order, lease boundaries and privacy without changing official output',async()=>{
 const original=console.log,old={...process.env},logs=[];
 try{
 Object.assign(process.env,env);console.log=x=>logs.push(x);
 const c={query(sql,cb){setImmediate(()=>cb(null,[]));},release(){}};
 const pool={getConnection(cb){setImmediate(()=>cb(null,c));}};p.instrumentPool(pool);
 async function run(mode){process.env.KTC_CPU_MODE=mode;const res=new EventEmitter();res.statusCode=201;res.writableFinished=true;res.json=x=>x;
 await new Promise((ok,no)=>p.middleware({method:'POST',url:'/api/production-temp'},res,async()=>{try{
 const conn=await new Promise((yes,fail)=>pool.getConnection((e,c)=>e?fail(e):yes(c)));
 for(const sql of ['BEGIN',"SELECT 'PRIVATE_BIND'",'COMMIT'])await new Promise((yes,fail)=>conn.query(sql,e=>e?fail(e):yes()));
 conn.release();res.emit('finish');ok();}catch(e){no(e);}}));
 return JSON.parse(logs.at(-1).slice('KTC_SUBMIT_PROFILE '.length));}
 const official=await run('official');assert.equal(official.diagnosticTrace,undefined);
 const diag=await run('cpu-profile');assert.equal(diag.diagnosticTrace.dropped,0);
 const {summarizeDiagnosticTrace:sum}=require('../../scripts/zero-cost/summarize-submit-profile.cjs');
 const result=sum([diag]);assert.equal(result.complete,true);assert.equal(result.sqlCount,3);assert.equal(result.acquisitionCount,1);
 assert.deepEqual(result.orderedStatements.map(x=>x.boundary),['BEGIN','statement','COMMIT']);
 assert.ok(result.leases[0].nonSqlHoldMs>=0);assert.doesNotMatch(JSON.stringify(result),/PRIVATE_BIND|SELECT/);
 assert.equal(sum([official]),null);assert.equal(sum([diag,official]).complete,false);
 const many={...diag,totalMs:diag.totalMs+1,sqlFingerprints:Array(21).fill(diag.sqlFingerprints[0]),diagnosticTrace:{dropped:0,events:[diag.diagnosticTrace.events[0],...Array.from({length:21},(_,i)=>({...diag.diagnosticTrace.events[1],startMs:i,endMs:i+.1})),{kind:'release',lease:1,group:'other',atMs:22}]}};
 assert.equal(sum([diag,many]).orderedStatements.length,21);
 console.log('TASK16_DIAGNOSTIC_ORDERED_TRACE_PASS');
 }finally{console.log=original;for(const key of [...Object.keys(env),'KTC_CPU_MODE']){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}}
});
