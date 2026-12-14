'use strict';
const fs=require('node:fs');
const {monitorEventLoopDelay,performance}=require('node:perf_hooks');
const read=p=>{try{return fs.readFileSync(p,'utf8').trim();}catch{return null;}};
const counters=s=>Object.fromEntries((s||'').split('\n').filter(Boolean).map(l=>{const [k,v]=l.split(/\s+/);return [k,Number(v)];}));
function snapshot(){
 const cpu=read('/proc/stat')?.split('\n')[0].trim().split(/\s+/).slice(1,9).map(Number);
 const disk=(read('/proc/diskstats')||'').split('\n').filter(Boolean).map(l=>{const a=l.trim().split(/\s+/);return {device:a[2],reads:+a[3],readMs:+a[6],writes:+a[7],writeMs:+a[10],busyMs:+a[12]};});
 const cgroup=pid=>{const rel=read('/proc/'+pid+'/cgroup')?.split('\n').find(l=>l.startsWith('0::'))?.slice(3);return rel===undefined?null:{cpu:counters(read('/sys/fs/cgroup'+rel.replace(/\/$/,'')+'/cpu.stat')),limit:read('/sys/fs/cgroup'+rel.replace(/\/$/,'')+'/cpu.max')};};
 return {at:Date.now(),cpu,disk,cgroups:{client:cgroup('self'),backend:cgroup(process.env.KTC_TELEMETRY_BACKEND_PID||'self'),mysql:process.env.KTC_TELEMETRY_MYSQL_PID?cgroup(process.env.KTC_TELEMETRY_MYSQL_PID):null}};
}
function install(){
 if(process.env.KTC_LOAD_CONFIRM!=='ISOLATED_TEST_ONLY'||process.env.DB_NAME!=='worker_management_staging_local'||process.env.DB_HOST!=='127.0.0.1'||process.env.NODE_ENV!=='test')return;
 const hist=monitorEventLoopDelay({resolution:20});hist.enable();let from=Date.now(),elu=performance.eventLoopUtilization();
 setInterval(()=>{const to=Date.now(),next=performance.eventLoopUtilization();const utilization=performance.eventLoopUtilization(next,elu).utilization;console.log('KTC_BURST_LOOP '+JSON.stringify({from,to,count:hist.count,p95Ms:hist.percentile(95)/1e6,maxMs:hist.max/1e6,utilization}));hist.reset();from=to;elu=next;},250).unref();
}
function summarize(){
 const dir='validation-artifacts/';
 const window=JSON.parse(fs.readFileSync(dir+'burst-window.json','utf8'));
 const lines=fs.readFileSync(dir+'backend.log','utf8').split('\n');
 const loop=lines.filter(l=>l.startsWith('KTC_BURST_LOOP ')).map(l=>JSON.parse(l.slice(15))).filter(x=>x.to>window.before.at&&x.from<window.after.at);
 const fingerprint=require('../../backend/utils/submitProfiler').sqlFingerprint('COMMIT');
 const profiles=lines.filter(l=>l.startsWith('KTC_SUBMIT_PROFILE ')).map(l=>JSON.parse(l.slice(19)));
 // Existing benchmark emits exactly one preflight before 400 burst submissions.
 const samples=profiles.slice(1).flatMap(x=>(x.sqlFingerprints||[]).filter(s=>s[0]===fingerprint).map(s=>s[2])).sort((a,b)=>a-b);
 const pct=p=>samples.length?samples[Math.ceil(samples.length*p)-1]:null;
 const a=window.before,b=window.after,delta=(x,y)=>y-x;
 const cpu=a.cpu&&b.cpu?a.cpu.map((v,i)=>delta(v,b.cpu[i])):null;
 const total=cpu?.reduce((s,v)=>s+v,0);
 const disk=b.disk.flatMap(y=>{const x=a.disk.find(d=>d.device===y.device);if(!x)return [];const reads=y.reads-x.reads,writes=y.writes-x.writes;return [{device:y.device,reads,writes,readLatencyMs:reads?(y.readMs-x.readMs)/reads:null,writeLatencyMs:writes?(y.writeMs-x.writeMs)/writes:null,busyMs:y.busyMs-x.busyMs}];});
 const cgroups=Object.fromEntries(Object.keys(b.cgroups).map(k=>{const x=a.cgroups[k],y=b.cgroups[k];return [k,x&&y?{limit:y.limit,delta:Object.fromEntries(Object.keys(y.cpu).filter(n=>Number.isFinite(x.cpu[n])).map(n=>[n,y.cpu[n]-x.cpu[n]]))}:null];}));
 const result={windowMs:b.at-a.at,cpuUtilization:total?1-(cpu[3]+cpu[4])/total:null,cpuIoWait:total?cpu[4]/total:null,cgroups,disk,loop,commit:{profileCount:profiles.length,count:samples.length,p50Ms:pct(.5),p95Ms:pct(.95),maxMs:samples.at(-1)??null,dropped:profiles.slice(1).reduce((s,x)=>s+(x.sqlFingerprintDropped||0),0)}};
 fs.writeFileSync(dir+'burst-telemetry.json',JSON.stringify(result,null,2));console.log('KTC_BURST_TELEMETRY '+JSON.stringify(result));
}
if(require.main===module)summarize();else if(process.env.KTC_BURST_TELEMETRY_PRELOAD==='1')install();
module.exports={snapshot};
