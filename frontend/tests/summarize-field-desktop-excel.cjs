'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
function summarize(documents,users,rounds=3){
 assert.ok(Number.isSafeInteger(users)&&users>0&&users<=100);
 assert.ok(Number.isSafeInteger(rounds)&&rounds>0);
 const groups=new Map();
 for(const doc of documents){
  assert.equal(doc.kind,'real-electron-renderer-local-only');
  assert.equal(doc.records.length,1);
  const r=doc.records[0];
  assert.ok(['ALL','MAI'].includes(r.scope)&&/^\d{4}-\d{2}-\d{2}$/.test(r.date)&&Number.isSafeInteger(r.startAt));
  const key=[r.date,r.scope,r.startAt].join('/');
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(r);
 }
 const max=(rows,key)=>rows.length&&rows.every(r=>Number.isFinite(r[key])&&r[key]>=0)?Math.max(...rows.map(r=>r[key])):null;
 const scenarios=new Map();
 for(const rows of groups.values()){
  const {date,scope,startAt}=rows[0];
  const complete=rows.length===users&&new Set(rows.map(r=>r.station)).size===users&&rows.every(r=>r.success===true&&r.state==='success'&&r.visibilityLost===false&&r.filesVerified===(scope==='ALL'?11:1)&&Number.isFinite(r.clickEpochMs)&&Math.abs(r.clickEpochMs-startAt)<=2000&&Number.isFinite(r.endEpochMs)&&Number.isFinite(r.elapsedMs)&&r.elapsedMs>=0&&Math.abs(r.endEpochMs-r.clickEpochMs-r.elapsedMs)<1)&&Math.max(...rows.map(r=>r.clickEpochMs))<=Math.min(...rows.map(r=>r.endEpochMs));
  const integrityComplete=scope==='MAI'&&rows.every(r=>r.dataIntegrity==='mai-identity-and-metrics-verified'&&Number.isSafeInteger(r.maiReportsVerified)&&r.maiReportsVerified>0&&/^[a-f0-9]{64}$/.test(r.manifestHash||''))&&new Set(rows.map(r=>r.manifestHash)).size===1;
  const result={date,scope,startAt,complete,integrityComplete,attempts:rows.length,successes:rows.filter(r=>r.success===true).length,rows};
  const key=date+'/'+scope;if(!scenarios.has(key))scenarios.set(key,[]);scenarios.get(key).push(result);
 }
 return [...scenarios.values()].map(batches=>{
  const {date,scope}=batches[0],valid=batches.filter(b=>b.complete),rows=valid.flatMap(b=>b.rows);
  const integrityComplete=valid.length>=rounds&&valid.length===batches.length&&valid.every(b=>b.integrityComplete)&&new Set(rows.map(r=>r.manifestHash)).size===1;
  return {date,scope,users,integrityComplete,acceptanceReady:false,requiredRounds:rounds,validRounds:valid.length,totalRounds:batches.length,complete:valid.length>=rounds&&valid.length===batches.length,attempts:batches.reduce((n,b)=>n+b.attempts,0),successes:batches.reduce((n,b)=>n+b.successes,0),maxElapsedMs:max(rows,'elapsedMs'),maxFirstBusyMs:max(rows,'firstBusyMs'),maxFrameGapMs:max(rows,'maxFrameGapMs'),maxLongTaskMs:max(rows,'maxLongTaskMs'),batches:batches.map(({rows,...b})=>b)};
 });
}
if(require.main===module){const [u,r,...files]=process.argv.slice(2);assert.ok(files.length);const results=summarize(files.map(f=>JSON.parse(fs.readFileSync(f,'utf8'))),Number(u),Number(r));console.log(JSON.stringify({kind:'field-e2e-max-summary',excludes:['NAS','non-MAI reconciliation','individual deduction and NG columns','formula semantics'],results},null,2));if(!results.length||results.some(x=>!x.complete))process.exitCode=1;}
module.exports={summarize};
