'use strict';
const fs=require('node:fs');

// Only digest IDs and fixed business-group labels are accepted from logs.
// Do not forward unexpected keys or arbitrary strings to the public summary.
const allowedGroups=new Set(['authorization','validation','master_data','standard_resolution','idempotency','report_persistence','audit','other']);
function summarizeFingerprints(records){
 const byId=new Map();let totalMs=0, count=0, dropped=0, invalid=0;
 for(const r of records){
  dropped+=Number.isSafeInteger(r.sqlFingerprintDropped)&&r.sqlFingerprintDropped>=0?r.sqlFingerprintDropped:0;
  for(const sample of Array.isArray(r.sqlFingerprints)?r.sqlFingerprints:[]){
   if(!Array.isArray(sample)||sample.length!==3){invalid++;continue;}
   const [id,group,ms]=sample;
   if(typeof id!=='string'||!(/^[a-f0-9]{64}$/.test(id)||id==='unknown')||!allowedGroups.has(group)||typeof ms!=='number'||!Number.isFinite(ms)||ms<0){invalid++;continue;}
   let item=byId.get(id);
   if(!item){item={fingerprint:id,samples:[],totalMs:0,groups:new Map()};byId.set(id,item);}
   item.samples.push(ms);item.totalMs+=ms;totalMs+=ms;count++;
   const g=item.groups.get(group)||{group,count:0,totalMs:0};
   g.count++;g.totalMs+=ms;item.groups.set(group,g);
  }
 }
 const top10=[...byId.values()].sort((a,b)=>b.totalMs-a.totalMs||a.fingerprint.localeCompare(b.fingerprint)).slice(0,10).map(item=>{
  const a=item.samples.sort((x,y)=>x-y);
  return {fingerprint:item.fingerprint,count:a.length,totalMs:item.totalMs,averageMs:item.totalMs/a.length,p95Ms:a[Math.ceil(a.length*.95)-1],maxMs:a[a.length-1],sharePercent:totalMs?100*item.totalMs/totalMs:0,groups:[...item.groups.values()].sort((a,b)=>b.totalMs-a.totalMs||a.group.localeCompare(b.group))};
 });
 return {count,totalMs,distinct:byId.size,dropped,invalid,top10};
}

// Counters count lookup attempts, not completed SQL samples. Missing or invalid
// records must never be interpreted as zero hits or as full burst coverage.
function summarizeFingerprintComputations(records,expectedRequests=400){
 let hits=0,misses=0,observedRequests=0,missingRequests=0,invalidRequests=0;
 for(const r of records){
  const c=r?.sqlFingerprintComputations;
  if(c===undefined){missingRequests++;continue;}
  if(!c||typeof c!=='object'||Array.isArray(c)||!Object.hasOwn(c,'hits')||!Object.hasOwn(c,'misses')||
     !Number.isSafeInteger(c.hits)||c.hits<0||!Number.isSafeInteger(c.misses)||c.misses<0||
     !Number.isSafeInteger(hits+misses+c.hits+c.misses)){invalidRequests++;continue;}
  hits+=c.hits;misses+=c.misses;observedRequests++;
 }
 const attempts=hits+misses;
 const complete=records.length===expectedRequests&&observedRequests===expectedRequests;
 return {expectedRequests,records:records.length,observedRequests,missingRequests,invalidRequests,complete,hits,misses,attempts,avoidedRegexSha256:hits,hitRatePercent:attempts?100*hits/attempts:null};
}

// All timestamps are relative to request ingress; interval unions avoid
// double-counting parallel queries or concurrent leases.
function unionMs(intervals){
 const sorted=intervals.filter(([s,e])=>Number.isFinite(s)&&Number.isFinite(e)&&s>=0&&e>=s).sort((a,b)=>a[0]-b[0]);
 let total=0,start=0,end=0;
 for(const [s,e] of sorted){if(s>end){total+=end-start;start=s;end=e;}else end=Math.max(end,e);}
 return total+end-start;
}
function summarizeDiagnosticTrace(records){
 const traced=records.filter(r=>r?.diagnosticTrace);
 if(!traced.length)return null;
 const slow=traced.reduce((a,b)=>a.totalMs>=b.totalMs?a:b);
 const raw=slow.diagnosticTrace;
 const validTime=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
 const validSite=s=>typeof s==='string'&&/^(controllers|services|models|middleware|utils|routes)\/[A-Za-z0-9_./-]+\.js:\d+:\d+$/.test(s);
 const boundaries=new Set(['statement','BEGIN','START TRANSACTION','COMMIT','ROLLBACK','SET TRANSACTION ISOLATION LEVEL READ COMMITTED']);
 const events=[];let invalid=0;
 for(const e of raw.events||[]){
  if(!e||!Number.isSafeInteger(e.lease)||e.lease<1||!allowedGroups.has(e.group)){invalid++;continue;}
  const base={kind:e.kind,lease:e.lease,group:e.group};
  if(e.kind==='release'&&validTime(e.atMs)){events.push({...base,atMs:e.atMs});continue;}
  if(!validTime(e.startMs)||!validTime(e.endMs)||e.endMs<e.startMs){invalid++;continue;}
  const time={startMs:e.startMs,endMs:e.endMs,site:Array.isArray(e.site)?e.site.filter(validSite).slice(0,4):[]};
  if(e.kind==='acquire'&&typeof e.ok==='boolean'){events.push({...base,...time,ok:e.ok});continue;}
  if(e.kind==='query'&&/^[a-f0-9]{64}$/.test(e.fingerprint)&&boundaries.has(e.boundary)){events.push({...base,...time,fingerprint:e.fingerprint,boundary:e.boundary});continue;}
  invalid++;
 }
 const queries=events.filter(e=>e.kind==='query').sort((a,b)=>a.startMs-b.startMs);
 const acquisitions=events.filter(e=>e.kind==='acquire');
 const releases=events.filter(e=>e.kind==='release');
 const leases=acquisitions.filter(e=>e.ok).map(e=>{
  const release=releases.find(r=>r.lease===e.lease);
  const sql=queries.filter(q=>q.lease===e.lease);
  const holdMs=release?release.atMs-e.endMs:null;
  const sqlMs=unionMs(sql.map(q=>[q.startMs,q.endMs]));
  return {lease:e.lease,group:e.group,waitMs:e.endMs-e.startMs,holdMs,sqlMs,nonSqlHoldMs:holdMs===null?null:Math.max(0,holdMs-sqlMs)};
 });
 const coveredMs=unionMs([...acquisitions,...queries].map(e=>[e.startMs,e.endMs]));
 return {tracedRequests:traced.length,expectedRequests:records.length,slowestServerMs:slow.totalMs,complete:traced.length===records.length&&raw.dropped===0&&invalid===0&&queries.length===slow.sqlFingerprints?.length&&leases.every(l=>l.holdMs!==null),dropped:raw.dropped,invalid,sqlCount:queries.length,acquisitionCount:acquisitions.length,coveredWaitAndSqlMs:coveredMs,outsideWaitAndSqlMs:Math.max(0,slow.totalMs-coveredMs),leases,orderedStatements:queries.map((q,i)=>({...q,sequence:i+1,durationMs:q.endMs-q.startMs}))};
}

function main(){
const lines=fs.readFileSync(process.argv[2],'utf8').split('\n');
const records=lines.filter(l=>l.startsWith('KTC_SUBMIT_PROFILE ')).map(l=>JSON.parse(l.slice('KTC_SUBMIT_PROFILE '.length)));
const burst=records.slice(1); // first POST is the existing submission preflight
const stats=values=>{const a=values.sort((x,y)=>x-y);if(!a.length)return null;const q=p=>Math.round(a[Math.ceil(a.length*p)-1]*100)/100;return {n:a.length,min:a[0],mean:a.reduce((sum,x)=>sum+x,0)/a.length,p50:q(.5),p95:q(.95),p99:q(.99),max:q(1)};};
const keys=[...new Set(records.flatMap(r=>Object.keys(r.metrics)))];
const result={poolSize:Number(process.env.DB_CONNECTION_LIMIT),requests:records.length,burstRequests:burst.length,burstServerMs:stats(burst.map(r=>r.totalMs)),statuses:{},serverMs:stats(records.map(r=>r.totalMs)),stages:{}};
for(const r of records)result.statuses[r.status]=(result.statuses[r.status]||0)+1;
for(const k of keys){const observed=records.filter(r=>r.metrics[k]);result.stages[k]={observedRequests:observed.length,msPerObservedRequest:stats(observed.map(r=>r.metrics[k].ms)),countPerRequest:stats(records.map(r=>r.metrics[k]?.count||0))};}
result.groups={};
for(const group of new Set(records.flatMap(r=>Object.keys(r.groups||{})))){
 const output=result.groups[group]={};
 for(const metric of ['pool_wait_ms','connection_hold_ms','query_execution_ms']){
  const values=records.map(r=>r.groups?.[group]?.[metric]).filter(Boolean);
  output[metric]={observedRequests:values.length,totalMs:values.reduce((sum,v)=>sum+v.ms,0),msPerObservedRequest:stats(values.map(v=>v.ms)),countPerRequest:stats(records.map(r=>r.groups?.[group]?.[metric]?.count||0))};
 }
}
result.sqlFingerprints=summarizeFingerprints(records);
result.burstSqlFingerprints=summarizeFingerprints(burst);
result.burstSqlFingerprintComputations=summarizeFingerprintComputations(burst);
const trace=summarizeDiagnosticTrace(burst);if(trace)result.diagnosticSlowestRequest=trace;
result.note='Stage sums can overlap; SQL is client-observed driver command latency, not database CPU. Missing stages are not zero. Fingerprint shares use summed observed command time, not wall time; dropped/invalid samples indicate incomplete coverage.';
fs.writeFileSync(process.argv[3],JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
if(records.length!==401||result.poolSize!==20||!result.stages.sql||!result.stages.connection_wait||!burst.every(r=>r.status===201&&r.metrics.authorization_query?.count>0))process.exitCode=1;

}
if(require.main===module)main();
module.exports={summarizeFingerprints,summarizeFingerprintComputations,summarizeDiagnosticTrace};
