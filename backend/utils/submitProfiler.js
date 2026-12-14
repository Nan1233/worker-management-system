'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const store = new AsyncLocalStorage();
const groups = new Set(['authorization','validation','master_data','standard_resolution','idempotency','report_persistence','audit','other']);
const names = new Set(['jwt','session','user','cache_hit','cache_miss','cache_join','role','permission','authorization_query','request_validation','business_validation','master_validation','standard_resolution','persistence','audit','connection_wait','sql','transaction','connection_hold','serialization']);
function enabled(env=process.env) {
 return env.NODE_ENV==='test' && env.KTC_SUBMIT_PROFILE==='1' && env.KTC_LOAD_CONFIRM==='ISOLATED_TEST_ONLY' && env.KTC_RUNTIME_ENV_CLASS==='STAGING' && env.DB_HOST==='127.0.0.1' && env.DB_NAME==='worker_management_staging_local' && env.KTC_CLOUDFLARE_WORKER!=='true';
}
const now=()=>process.hrtime.bigint();
// Hash only a redacted SQL shape. Never emit SQL text, identifiers, comments,
// literals, bind values, driver errors or result rows. The digest is stable
// across whitespace, keyword case and literal values in supported SQL syntax.
const {createHash}=require('node:crypto');
function sqlFingerprint(input){
 const sql=typeof input==='string'?input:typeof input?.sql==='string'?input.sql:null;
 if(!sql)return 'unknown';
 const shape=sql.replace(/\/\*[\s\S]*?\*\/|--(?=\s)[^\r\n]*|#[^\r\n]*|'(?:\\[\s\S]|''|[^'\\])*'|"(?:\\[\s\S]|""|[^"\\])*"|(?:\b0x[0-9a-f]+\b|\b0b[01]+\b|(?<![\w$])(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?![\w$]))/gi,m=>/^(?:\/\*|--|#)/.test(m)?' ':'?')
  .trim().toLowerCase().replace(/\s+/g,' ').replace(/\s*([(),=<>!+*/;%?-])\s*/g,'$1');
 return createHash('sha256').update(shape).digest('hex');
}
function fingerprintTimer(input){
 const s=store.getStore();
 if(!s||s.lifecycle.closed)return ()=>{};
 const id=sqlFingerprint(input), name=group(), begin=now();
 let done=false;
 return ()=>{
  if(done||s.lifecycle.closed)return;
  done=true;
  // Request-local samples allow exact per-execution percentiles across requests.
  // Bound memory; explicitly count any omitted samples instead of pretending
  // that a partial percentile is complete.
  if(s.fingerprintSamples.length>=2048){s.fingerprintDropped.count++;return;}
  s.fingerprintSamples.push([id,name,Number(now()-begin)/1e6]);
 };
}

function groupFor(name){return ({jwt:'authorization',session:'authorization',user:'authorization',role:'authorization',permission:'authorization',authorization_query:'authorization',request_validation:'validation',business_validation:'validation',master_validation:'master_data',standard_resolution:'standard_resolution',persistence:'report_persistence',audit:'audit',idempotency:'idempotency',training_snapshot:'master_data'})[name];}
function group(){return store.getStore()?.group||'other';}
function within(name,fn){const s=store.getStore();return s&&!s.lifecycle.closed&&groups.has(name)?store.run({...s,group:name},fn):fn();}
function grouped(metric,name=group()){const s=store.getStore();if(!s||s.lifecycle.closed)return ()=>{};const t=now();let done=false;return()=>{if(done)return;done=true;const g=s.groups[name]||(s.groups[name]=Object.create(null));const m=g[metric]||(g[metric]={count:0,ms:0});m.count++;m.ms+=Number(now()-t)/1e6;};}
function start(name) {
 const s=store.getStore();
 if(!s||s.lifecycle.closed||!names.has(name))return ()=>{};
 const t=now();let done=false;
 return ()=>{if(done||s.lifecycle.closed)return;done=true;const m=s.metrics[name]||(s.metrics[name]={count:0,ms:0});m.count++;m.ms+=Number(now()-t)/1e6;};
}
function measure(name,fn) {
 const end=start(name);
 try {const v=within(groupFor(name),fn);if(v&&typeof v.then==='function')return v.finally(end);end();return v;}catch(e){end();throw e;}
}
function count(name){const s=store.getStore();if(!s||s.lifecycle.closed||!names.has(name))return;const m=s.metrics[name]||(s.metrics[name]={count:0,ms:0});m.count++;}
function middleware(req,res,next){
 if(!enabled()||req.method!=='POST'||String(req.originalUrl||req.url).split('?')[0]!=='/api/production-temp')return next();
 const s={metrics:Object.create(null),groups:Object.create(null),fingerprintSamples:[],fingerprintDropped:{count:0},lifecycle:{closed:false}};const t=now();
 const json=res.json;res.json=function(...args){return measure('serialization',()=>json.apply(this,args));};
 const finish=()=>{if(s.lifecycle.closed)return;s.lifecycle.closed=true;try{console.log('KTC_SUBMIT_PROFILE '+JSON.stringify({status:res.writableFinished?res.statusCode:499,totalMs:Number(now()-t)/1e6,metrics:s.metrics,groups:s.groups,sqlFingerprints:s.fingerprintSamples,sqlFingerprintDropped:s.fingerprintDropped.count}));}catch{}};
 res.once('finish',finish);res.once('close',finish);
 return store.run(s,next);
}
// Express next can synchronously invoke the next middleware; stop timing before forwarding.
function wrap(name,handler){return function(req,res,next){if(!store.getStore())return handler(req,res,next);const end=start(name);try{const parent=store.getStore();const v=within(groupFor(name),()=>handler(req,res,(...args)=>{end();return store.run(parent,()=>next(...args));}));if(v&&typeof v.then==='function')return v.finally(end);end();return v;}catch(e){end();throw e;}};}
function active(){const s=store.getStore();return Boolean(s&&!s.lifecycle.closed);}
// mysql2 callback pool instrumentation. Pool.query/execute internally acquire a
// connection and call its query/execute. Instrument only that acquired connection,
// never the outer pool call, so statements are not counted twice.
function instrumentPool(pool) {
 if(!enabled())return;
 const get=pool.getConnection;
 const patched=new WeakSet();
 const leases=new WeakMap();
 pool.getConnection=function(cb){
  const context=store.getStore();
  const wait=start('connection_wait');
  const waitGroup=grouped('pool_wait_ms');
  const acquisitionGroup=group();
  return get.call(this,(err,conn)=>store.run(context,()=>{
   wait();waitGroup();
   if(!err&&conn){
    const hold=start('connection_hold');
    const holdGroup=grouped('connection_hold_ms',acquisitionGroup);
    leases.set(conn,()=>{hold();holdGroup();});
    if(!patched.has(conn)){
     patched.add(conn);
     for(const method of ['release','destroy','end']){
      const original=conn[method];if(typeof original!=='function')continue;
      conn[method]=function(...args){const finish=leases.get(this);leases.delete(this);if(finish)finish();return original.apply(this,args);};
     }
     for(const method of ['query','execute']){
      const original=conn[method];
      conn[method]=function(...args){
       if(!active())return original.apply(this,args);
       const fingerprintEnd=fingerprintTimer(args[0]);
       const totalEnd=start('sql');const groupEnd=grouped('query_execution_ms');const end=()=>{totalEnd();groupEnd();fingerprintEnd();};
       const last=args.length-1;
       if(typeof args[last]==='function'){
        const cb=args[last];args[last]=function(...values){end();return cb.apply(this,values);};
       }else if(args[0] && typeof args[0].onResult==='function'){
        // Pool.query passes an existing mysql2 Query command instead of a callback.
        const command=args[0], cb=command.onResult;
        command.onResult=function(...values){end();return cb.apply(this,values);};
       }else return original.apply(this,args);
       try{return original.apply(this,args);}catch(e){end();throw e;}
      };
     }
    }
    // A lease is ended once, before returning the physical connection to the pool.
    // Automatic mysql2 release and explicit transaction release share this hook.
   }
   return cb(err,conn);
  }));
 };
}
module.exports={enabled,middleware,measure,start,count,wrap,active,instrumentPool,within,sqlFingerprint};
