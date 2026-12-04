'use strict';
// Offline analysis only; does not contact the API, NAS or modify workbooks.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
function parseLog(text,station){
 const starts=new Map(),rows=[],seen=new Set();
 for(const line of text.split(/\r?\n/)){
  const m=line.match(/^\[([^\]]+)\] \[[^\]]+\] (MANUAL_EXCEL_SYNC_REQUESTED|MANUAL_EXCEL_SYNC_FINISHED|MANUAL_EXCEL_SYNC_FAILED) (\{.*\})$/);
  if(!m)continue;
  let d;try{d=JSON.parse(m[3]);}catch{continue;}
  if(typeof d.requestId!=='string'||!d.requestId||d.scope!=='month')continue;
  const at=Date.parse(m[1]);if(!Number.isFinite(at))continue;
  if(m[2]==='MANUAL_EXCEL_SYNC_REQUESTED'){if(!starts.has(d.requestId))starts.set(d.requestId,{d,at});continue;}
  const start=starts.get(d.requestId);if(!start||seen.has(d.requestId))continue;
  seen.add(d.requestId);
  const {date,processCodes}=start.d;
  if(d.date!==date||JSON.stringify(d.processCodes)!==JSON.stringify(processCodes))continue;
  if(!Number.isFinite(d.elapsedMs)||d.elapsedMs<0||at<start.at)continue;
  const success=m[2]==='MANUAL_EXCEL_SYNC_FINISHED'&&d.success===true&&d.skipped!==true;
  rows.push({station,id:d.requestId,date,scope:processCodes?processCodes.join(','):'ALL',startMs:start.at,endMs:at,elapsedMs:d.elapsedMs,success,primarySavedCount:d.primarySavedCount??null,mirrorSavedCount:d.mirrorSavedCount??null,mirrorErrorCount:d.mirrorErrorCount??null});
 }
 return {rows,unfinished:[...starts.keys()].filter(id=>!seen.has(id)).length};
}
function summarize(entries,{date,scope,users,rounds=3,windowMs=10000}){
 assert.match(date,/^\d{4}-\d{2}-\d{2}$/);assert.ok(typeof scope==='string'&&scope.length);
 assert.ok(Number.isSafeInteger(users)&&users>=1&&users<=100);
 assert.ok(Number.isSafeInteger(rounds)&&rounds>=1&&rounds<=20);
 assert.ok(Number.isSafeInteger(windowMs)&&windowMs>=0&&windowMs<=30000);
 const rows=entries.filter(r=>r.date===date&&r.scope===scope).sort((a,b)=>a.startMs-b.startMs);
 const batches=[];let current=[];
 for(const row of rows){if(current.length&&row.startMs-current[0].startMs>windowMs){batches.push(current);current=[];}current.push(row);}
 if(current.length)batches.push(current);
 const results=batches.map(batch=>{
  const stations=new Set(batch.map(r=>r.station));
  const success=batch.filter(r=>r.success).length;
  const overlap=Math.max(...batch.map(r=>r.startMs))<=Math.min(...batch.map(r=>r.endMs));
  const valid=batch.length===users&&stations.size===users&&overlap;
  return {valid,users:stations.size,attempts:batch.length,success,failed:batch.length-success,overlap,startSpreadMs:Math.max(...batch.map(r=>r.startMs))-Math.min(...batch.map(r=>r.startMs)),maxMs:Math.max(...batch.map(r=>r.elapsedMs)),primarySavedCount:batch.reduce((n,r)=>n+(r.primarySavedCount||0),0),mirrorSavedCount:batch.reduce((n,r)=>n+(r.mirrorSavedCount||0),0),records:batch};
 });
 const valid=results.filter(b=>b.valid);
 return {date,scope,users,requiredRounds:rounds,validRounds:valid.length,invalidRounds:results.length-valid.length,complete:valid.length>=rounds&&valid.length===results.length&&valid.every(b=>b.failed===0),maxMs:valid.length?Math.max(...valid.map(b=>b.maxMs)):null,results};
}
function main(){
 const [date,scope,userArg,roundArg,...files]=process.argv.slice(2);
 if(!files.length)throw Error('Usage: node analyze-field-excel-timing.cjs YYYY-MM-DD ALL|MAI users rounds station1.log station2.log ...');
 const stations=new Set();const entries=[];let unfinished=0;
 for(const file of files){const station=path.basename(file);if(stations.has(station))throw Error('Use unique station log filenames');stations.add(station);const p=parseLog(fs.readFileSync(file,'utf8'),station);entries.push(...p.rows);unfinished+=p.unfinished;}
 const output={kind:'field-desktop-log-analysis',clockSyncRequired:true,unfinished,...summarize(entries,{date,scope,users:Number(userArg),rounds:Number(roundArg)})};
 console.log(JSON.stringify(output,null,2));if(!output.complete||unfinished)process.exitCode=1;
}
if(require.main===module)main();
module.exports={parseLog,summarize};
