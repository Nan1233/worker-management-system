'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const store = new AsyncLocalStorage();
const names = new Set(['jwt','session','user','cache_hit','cache_miss','cache_join','role','permission','authorization_query','request_validation','business_validation','master_validation','standard_resolution','persistence','audit','connection_wait','sql','transaction','connection_hold','serialization']);
function enabled(env=process.env) {
 return env.NODE_ENV==='test' && env.KTC_SUBMIT_PROFILE==='1' && env.KTC_LOAD_CONFIRM==='ISOLATED_TEST_ONLY' && env.KTC_RUNTIME_ENV_CLASS==='STAGING' && env.DB_HOST==='127.0.0.1' && env.DB_NAME==='worker_management_staging_local' && env.KTC_CLOUDFLARE_WORKER!=='true';
}
const now=()=>process.hrtime.bigint();
function start(name) {
 const s=store.getStore();
 if(!s||s.closed||!names.has(name))return ()=>{};
 const t=now();let done=false;
 return ()=>{if(done||s.closed)return;done=true;const m=s.metrics[name]||(s.metrics[name]={count:0,ms:0});m.count++;m.ms+=Number(now()-t)/1e6;};
}
function measure(name,fn) {
 const end=start(name);
 try {const v=fn();if(v&&typeof v.then==='function')return v.finally(end);end();return v;}catch(e){end();throw e;}
}
function count(name){const s=store.getStore();if(!s||s.closed||!names.has(name))return;const m=s.metrics[name]||(s.metrics[name]={count:0,ms:0});m.count++;}
function middleware(req,res,next){
 if(!enabled()||req.method!=='POST'||String(req.originalUrl||req.url).split('?')[0]!=='/api/production-temp')return next();
 const s={metrics:Object.create(null),closed:false};const t=now();
 const json=res.json;res.json=function(...args){return measure('serialization',()=>json.apply(this,args));};
 const finish=()=>{if(s.closed)return;s.closed=true;try{console.log('KTC_SUBMIT_PROFILE '+JSON.stringify({status:res.writableFinished?res.statusCode:499,totalMs:Number(now()-t)/1e6,metrics:s.metrics}));}catch{}};
 res.once('finish',finish);res.once('close',finish);
 return store.run(s,next);
}
// Express next can synchronously invoke the next middleware; stop timing before forwarding.
function wrap(name,handler){return function(req,res,next){if(!store.getStore())return handler(req,res,next);const end=start(name);try{const v=handler(req,res,(...args)=>{end();return next(...args);});if(v&&typeof v.then==='function')return v.finally(end);end();return v;}catch(e){end();throw e;}};}
function active(){const s=store.getStore();return Boolean(s&&!s.closed);}
// mysql2 callback pool instrumentation. Pool.query/execute internally acquire a
// connection and call its query/execute. Instrument only that acquired connection,
// never the outer pool call, so statements are not counted twice.
function instrumentPool(pool) {
 if(!enabled())return;
 const get=pool.getConnection;
 const patched=new WeakSet();
 pool.getConnection=function(cb){
  const context=store.getStore();
  const wait=start('connection_wait');
  return get.call(this,(err,conn)=>store.run(context,()=>{
   wait();
   if(!err&&conn){
    if(!patched.has(conn)){
     patched.add(conn);
     for(const method of ['query','execute']){
      const original=conn[method];
      conn[method]=function(...args){
       if(!active())return original.apply(this,args);
       const end=start('sql');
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
    // mysql2 also calls release internally on completion. Do not override
    // acquisition/release semantics or count a hold across pool borrowers.
   }
   return cb(err,conn);
  }));
 };
}
module.exports={enabled,middleware,measure,start,count,wrap,active,instrumentPool};
