'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {performance}=require('node:perf_hooks');
const {fixture}=require('./benchmark-excel-engine.cjs');
const {buildWorkerSplit,PROCESS_CODES}=require('../electron/excelExportContractPatch.v6.cjs');
const {snapshotKey,createSnapshotCache}=require('../electron/excelSnapshotCache.cjs');
async function main(){
 const n=Number(process.env.KTC_SUMMARY_ROWS||5000);
 assert.ok(Number.isInteger(n)&&n>0&&n<=5000);
 const payload={dataSource:'tidb.production_reports.approved',yearMonth:'2026-12',processes:{},formulaSettings:{},diagnostics:{}};
 for(const code of PROCESS_CODES){payload.processes[code]=fixture(code,n).processes[code];payload.diagnostics[code]={reports:n};}
 const options={appPath:path.resolve(__dirname,'..'),date:'2026-12-01',payload};
 const identity={apiBaseUrl:'https://synthetic.invalid/api',token:'synthetic-session',date:options.date};
 const cache=createSnapshotCache();
 const start=performance.now();
 const key=snapshotKey({...identity,payload});
 assert.ok(key);assert.equal(cache.get(key),null);
 const built=await require('../electron/excelExportWorker.cjs').buildInWorker(options);
 assert.equal(built.processes.length,PROCESS_CODES.length);assert.ok(built.summary);
 const stored=cache.put(key,built);
 const coldMs=performance.now()-start;
 assert.ok(stored,'Generated output exceeds cache budget');
 global.gc?.();
 const warm=[];
 for(let i=0;i<5;i++){
  const t=performance.now();
  const fresh=structuredClone(payload);
  const hit=cache.get(snapshotKey({...identity,payload:fresh}));
  assert.equal(hit,built);
  warm.push(Math.round(performance.now()-t));
 }
 const changed=structuredClone(payload);changed.processes[PROCESS_CODES[0]].reports[0].tt_ok++;
 assert.equal(cache.get(snapshotKey({...identity,payload:changed})),null);
 assert.equal(cache.get(snapshotKey({...identity,token:'other-session',payload})),null);
 console.log(JSON.stringify({success:true,reports:n*PROCESS_CODES.length,coldMs:Math.round(coldMs),warmMs:warm,maxWarmMs:Math.max(...warm),cache:cache.stats(),note:'Synthetic engine/cache only; warm includes payload cloning and hashing, excludes network, GUI, disk and NAS'},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
