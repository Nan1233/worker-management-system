'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const store = new AsyncLocalStorage();
const groups = new Set(['authorization','validation','master_data','standard_resolution','idempotency','report_persistence','audit','other']);
const names = new Set(['jwt','session','user','cache_hit','cache_miss','cache_join','role','permission','authorization_query','request_validation','business_validation','master_validation','standard_resolution','persistence','audit','connection_wait','sql','transaction','connection_hold','serialization']);
function enabled(env=process.env) {
 return env.NODE_ENV==='test' && env.KTC_SUBMIT_PROFILE==='1' && env.KTC_LOAD_CONFIRM==='ISOLATED_TEST_ONLY' && env.KTC_RUNTIME_ENV_CLASS==='STAGING' && env.DB_HOST==='127.0.0.1' && env.DB_NAME==='worker_management_staging_local' && env.KTC_CLOUDFLARE_WORKER!=='true';
}
const now=()=>process.hrtime.bigint();
// Only the existing disposable CPU diagnostic lane receives detailed traces.
// Capture source coordinates, not stack text, SQL, arguments or error messages.
function diagnosticEnabled(env=process.env){return enabled(env)&&env.KTC_CPU_MODE==='cpu-profile';}
function traceTime(trace){return Number(now()-trace.origin)/1e6;}
function traceSite(){
 const frames=String(new Error().stack||'').split('\n').slice(1);
 const sites=[];
 for(const frame of frames){
  const m=frame.match(/(?:^|[\\/])backend[\\/](controllers|services|models|middleware|utils|routes)[\\/]([A-Za-z0-9_./-]+\.js):(\d+):(\d+)\)?$/);
  if(m&&m[2]!=='submitProfiler.js')sites.push(m[1]+'/'+m[2]+':'+m[3]+':'+m[4]);
 }
 return sites.slice(0,4);
}
function traceEvent(trace,event){
 if(trace.events.length>=256){trace.dropped++;return null;}
 trace.events.push(event);return event;
}
function boundary(input){
 const sql=typeof input==='string'?input:typeof input?.sql==='string'?input.sql:'';
 const m=sql.trim().match(/^(BEGIN|START TRANSACTION|COMMIT|ROLLBACK|SET TRANSACTION ISOLATION LEVEL READ COMMITTED)\s*;?$/i);
 return m?m[1].toUpperCase():'statement';
}
// Hash only a redacted SQL shape. Never emit SQL text, identifiers, comments,
// literals, bind values, driver errors or result rows. The digest is stable
// across whitespace, keyword case and literal values in supported SQL syntax.
const {createHash}=require('node:crypto');
function computeFingerprint(input){
 const sql=typeof input==='string'?input:typeof input?.sql==='string'?input.sql:null;
 if(!sql)return 'unknown';
 const shape=sql.replace(/\/\*[\s\S]*?\*\/|--(?=\s)[^\r\n]*|#[^\r\n]*|'(?:\\[\s\S]|''|[^'\\])*'|"(?:\\[\s\S]|""|[^"\\])*"|(?:\b0x[0-9a-f]+\b|\b0b[01]+\b|(?<![\w$])(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?![\w$]))/gi,m=>/^(?:\/\*|--|#)/.test(m)?' ':'?')
  .trim().toLowerCase().replace(/\s+/g,' ').replace(/\s*([(),=<>!+*/;%?-])\s*/g,'$1');
 return createHash('sha256').update(shape).digest('hex');
}
// Only exact, reviewed source constants are retained. Runtime SQL is never a cache key.
const trustedTemplates=Object.freeze([
 "BEGIN",
 "START TRANSACTION",
 "COMMIT",
 "ROLLBACK",
 "\n        INSERT INTO user_sessions (\n            user_id,\n            refresh_token,\n            device_id,\n            device_name,\n            user_agent,\n            ip_address,\n            expires_at\n        )\n        VALUES (?, ?, ?, ?, ?, ?, ?)\n    ",
 "\n        SELECT\n            us.id,\n            us.user_id,\n            us.refresh_token,\n            us.device_id,\n            us.device_name,\n            us.user_agent,\n            us.ip_address,\n            us.last_used_at,\n            us.expires_at,\n            us.revoked_at,\n            us.created_at,\n\n            u.username,\n            u.full_name,\n            u.role,\n            u.status,\n\n            w.id AS worker_id,\n            w.worker_code,\n            w.status AS worker_status\n\n        FROM user_sessions us\n\n        INNER JOIN users u\n            ON u.id = us.user_id\n\n        LEFT JOIN workers w\n            ON w.user_id = u.id\n\n        WHERE us.refresh_token IN (?, ?)\n          AND us.revoked_at IS NULL\n\n        LIMIT 1\n    ",
 "\n        UPDATE user_sessions\n        SET last_used_at = NOW()\n        WHERE refresh_token IN (?, ?)\n          AND revoked_at IS NULL\n    ",
 "\n        UPDATE user_sessions\n        SET revoked_at = NOW()\n        WHERE refresh_token IN (?, ?)\n          AND revoked_at IS NULL\n    ",
 "\n        UPDATE user_sessions\n        SET revoked_at = NOW()\n        WHERE user_id = ?\n          AND revoked_at IS NULL\n    ",
 "SELECT process_id FROM manager_processes WHERE manager_id=? ORDER BY process_id",
 "SELECT u.id,u.username,u.role,u.status,w.id AS worker_id,w.status AS worker_status,DATABASE() AS database_name FROM users u LEFT JOIN workers w ON w.user_id=u.id WHERE u.id=? LIMIT 1",
 "\n\n                SELECT\n\n                    w.id AS worker_id,\n\n                    w.user_id,\n\n                    w.worker_code,\n\n                    w.phone,\n\n                    w.department,\n\n                    w.position,\n\n                    w.training_percent,\n\n                    w.status,\n\n                    w.created_at,\n\n                    w.updated_at,\n\n                    u.full_name,\n\n                    u.username,\n\n                    u.role\n\n                FROM workers AS w\n\n                INNER JOIN users AS u\n                    ON w.user_id = u.id\n\n                WHERE w.user_id = ?\n\n                LIMIT 1\n\n            ",
 "\n\n        INSERT INTO workers\n        (\n            user_id,\n\n            worker_code,\n\n            phone,\n\n            department,\n\n            position,\n\n            training_percent,\n\n            status\n        )\n\n        VALUES\n        (\n            ?,\n            ?,\n            ?,\n            ?,\n            ?,\n            ?,\n            ?\n        )\n\n    ",
 "\n\n        UPDATE workers\n\n        SET\n\n            training_percent = ?,\n\n            updated_at =\n                CURRENT_TIMESTAMP\n\n        WHERE id = ?\n\n    "
]);
const trustedFingerprints=new Map(trustedTemplates.map(sql=>[sql,computeFingerprint(sql)]));
function sqlFingerprint(input){
 const sql=typeof input==='string'?input:typeof input?.sql==='string'?input.sql:null;
 return trustedFingerprints.get(sql)??computeFingerprint(sql);
}
function fingerprintTimer(input){
 const s=store.getStore();
 if(!s||s.lifecycle.closed)return ()=>{};
 const sql=typeof input==='string'?input:typeof input?.sql==='string'?input.sql:null;
 const cached=trustedFingerprints.get(sql);
 const id=cached??computeFingerprint(sql), name=group(), begin=now();
 s.fingerprintComputations[cached===undefined?'misses':'hits']++;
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
 const s={metrics:Object.create(null),groups:Object.create(null),fingerprintSamples:[],fingerprintDropped:{count:0},fingerprintComputations:{hits:0,misses:0},lifecycle:{closed:false}};const t=now();
 if(diagnosticEnabled())s.trace={origin:t,events:[],dropped:0,nextLease:0};
 const json=res.json;res.json=function(...args){return measure('serialization',()=>json.apply(this,args));};
 const finish=()=>{if(s.lifecycle.closed)return;s.lifecycle.closed=true;try{console.log('KTC_SUBMIT_PROFILE '+JSON.stringify({status:res.writableFinished?res.statusCode:499,totalMs:Number(now()-t)/1e6,metrics:s.metrics,groups:s.groups,sqlFingerprints:s.fingerprintSamples,sqlFingerprintDropped:s.fingerprintDropped.count,sqlFingerprintComputations:s.fingerprintComputations,...(s.trace?{diagnosticTrace:{events:s.trace.events,dropped:s.trace.dropped}}:{})}));}catch{}};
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
  const trace=context?.trace;
  const lease=trace?{id:++trace.nextLease,group:acquisitionGroup}:null;
  const acquisition=trace?traceEvent(trace,{kind:'acquire',lease:lease.id,group:acquisitionGroup,startMs:traceTime(trace),endMs:null,site:traceSite()}):null;
  return get.call(this,(err,conn)=>store.run(context,()=>{
   wait();waitGroup();
   if(acquisition){acquisition.endMs=traceTime(trace);acquisition.ok=!err&&Boolean(conn);}
   if(!err&&conn){
    const hold=start('connection_hold');
    const holdGroup=grouped('connection_hold_ms',acquisitionGroup);
    const finish=()=>{hold();holdGroup();if(trace)traceEvent(trace,{kind:'release',lease:lease.id,group:acquisitionGroup,atMs:traceTime(trace)});};
    if(lease)finish.traceLease=lease;
    leases.set(conn,finish);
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
       const trace=store.getStore()?.trace;
       const lease=trace?leases.get(this)?.traceLease:null;
       const command=trace?traceEvent(trace,{kind:'query',lease:lease?.id??null,group:group(),fingerprint:sqlFingerprint(args[0]),boundary:boundary(args[0]),site:traceSite(),startMs:traceTime(trace),endMs:null}):null;
       const totalEnd=start('sql');const groupEnd=grouped('query_execution_ms');const end=()=>{totalEnd();groupEnd();fingerprintEnd();if(command&&command.endMs===null)command.endMs=traceTime(trace);};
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
