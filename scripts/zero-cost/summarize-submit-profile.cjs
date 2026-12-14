'use strict';
const fs=require('node:fs');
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
result.note='Stage sums can overlap; SQL is client-observed driver command latency, not database CPU. Missing stages are not zero.';
fs.writeFileSync(process.argv[3],JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
if(records.length!==401||result.poolSize!==20||!result.stages.sql||!result.stages.connection_wait||!burst.every(r=>r.status===201&&r.metrics.authorization_query?.count>0))process.exitCode=1;
