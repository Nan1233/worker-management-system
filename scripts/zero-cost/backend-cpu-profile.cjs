'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {performance}=require('node:perf_hooks');
const dir=process.env.KTC_CPU_PROFILE_DIR;
function backendTicks(){
 const pid=process.env.KTC_TELEMETRY_BACKEND_PID;
 if(!/^\d+$/.test(pid||''))throw Error('Backend PID missing');
 const s=fs.readFileSync('/proc/'+pid+'/stat','utf8');
 const a=s.slice(s.lastIndexOf(')')+2).split(/\s+/);
 return {user:+a[11],system:+a[12],start:a[19]};
}
function snapshot(){return {backend:backendTicks(),client:process.cpuUsage(),at:performance.now()};}
function delta(a,b){
 if(a.backend.start!==b.backend.start)throw Error('Backend PID changed');
 const hz=Number(process.env.KTC_CPU_TICKS);
 if(!(hz>0))throw Error('Missing clock tick rate');
 return {windowMs:b.at-a.at,backendUserMs:(b.backend.user-a.backend.user)*1000/hz,backendSystemMs:(b.backend.system-a.backend.system)*1000/hz,clientUserMs:(b.client.user-a.client.user)/1000,clientSystemMs:(b.client.system-a.client.system)/1000};
}
function category(f){
 const n=f.functionName||'',u=f.url||'';
 if(/garbage collector/i.test(n))return 'gc';
 if(/idle|program/i.test(n)&&!u)return 'runtime';
 if(/sqlFingerprint|fingerprintTimer/.test(n))return 'sql_fingerprint';
 if(/submitProfiler|burst-telemetry|backend-cpu-profile/.test(u))return 'profiler';
 if(/auth|permission|session|jwt/i.test(u+' '+n))return 'authorization';
 if(/stringify|serialize|parseJSON/i.test(n))return 'json';
 if(/console|logger|logging|writeGeneric/i.test(u+' '+n))return 'logging';
 if(/mysql2/.test(u))return 'sql_driver';
 if(/\/backend\/(services|models|routes|controllers)\//.test(u))return 'business';
 return 'other';
}
function summarize(profile){
 const nodes=new Map(profile.nodes.map(n=>[n.id,n])),parents=new Map();
 for(const n of nodes.values())for(const c of n.children||[])parents.set(c,n.id);
 const functions=new Map(),categories={};let sampledMs=0;
 for(let i=0;i<profile.samples.length;i++){
  const ms=profile.timeDeltas[i]/1000;sampledMs+=ms;
  let id=profile.samples[i],leaf=true;const seen=new Set();
  while(nodes.has(id)){
   const f=nodes.get(id).callFrame,key=JSON.stringify([f.functionName,f.url,f.lineNumber,f.columnNumber]);
   if(!seen.has(key)){
    const row=functions.get(key)||{name:f.functionName||'(anonymous)',url:f.url.replace(/^.*\/worker-management-system\//,''),line:f.lineNumber+1,category:category(f),selfMs:0,totalMs:0};
    row.totalMs+=ms;if(leaf){row.selfMs+=ms;categories[row.category]=(categories[row.category]||0)+ms;}functions.set(key,row);seen.add(key);
   }
   leaf=false;id=parents.get(id);
  }
 }
 const rows=[...functions.values()];
 return {sampledMs,samples:profile.samples.length,categories,topSelf:rows.sort((a,b)=>b.selfMs-a.selfMs).slice(0,10),topTotal:[...rows].sort((a,b)=>b.totalMs-a.totalMs).slice(0,10),note:'V8 sampled elapsed time, includes idle; inclusive times overlap; categories heuristic'};
}
function install(){
 if(process.env.NODE_ENV!=='test'||process.env.KTC_LOAD_CONFIRM!=='ISOLATED_TEST_ONLY'||process.env.DB_HOST!=='127.0.0.1'||process.env.DB_NAME!=='worker_management_staging_local'||!dir)throw Error('Unsafe CPU profile environment');
 const session=new (require('node:inspector').Session)();session.connect();
 const post=(m,p={})=>new Promise((resolve,reject)=>session.post(m,p,(e,v)=>e?reject(e):resolve(v)));
 let started=false,busy=false;
 process.on('SIGUSR2',async()=>{if(busy)return;busy=true;try{
  if(!started){await post('Profiler.enable');await post('Profiler.setSamplingInterval',{interval:1000});await post('Profiler.start');started=true;fs.writeFileSync(path.join(dir,'cpu-started'),'1');}
  else {const {profile}=await post('Profiler.stop');fs.writeFileSync(path.join(dir,'backend.cpuprofile'),JSON.stringify(profile));fs.writeFileSync(path.join(dir,'cpu-stopped'),'1');session.disconnect();}
 }catch(e){fs.writeFileSync(path.join(dir,'cpu-error'),String(e.message));}finally{busy=false;}});
}
async function signal(phase){
 if(process.env.KTC_CPU_MODE!=='cpu-profile')return;
 process.kill(Number(process.env.KTC_TELEMETRY_BACKEND_PID),'SIGUSR2');
 for(let i=0;i<200;i++){if(fs.existsSync(path.join(dir,'cpu-error')))throw Error('CPU profiler failed');if(fs.existsSync(path.join(dir,'cpu-'+phase)))return;await new Promise(r=>setTimeout(r,25));}
 throw Error('CPU profiler acknowledgement missing');
}
if(require.main===module){const result=summarize(JSON.parse(fs.readFileSync(path.join(dir,'backend.cpuprofile'),'utf8')));fs.writeFileSync('validation-artifacts/backend-cpu-top.json',JSON.stringify(result,null,2));console.log('KTC_CPU_TOP '+JSON.stringify(result));}
else if(process.env.KTC_CPU_PRELOAD==='1')install();
module.exports={snapshot,delta,signal,summarize};
