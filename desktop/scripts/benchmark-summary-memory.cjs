'use strict';
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
async function worker(){
 const {fixture}=require('./benchmark-excel-engine.cjs');
 const {PROCESS_CODES}=require('../electron/excelExportContractPatch.v6.cjs');
 const {buildMonthlySummaryWorkbookLocal}=require('../electron/monthlyWorkbookLocal.cjs');
 const n=Number(process.env.KTC_SUMMARY_ROWS||5000);
 assert.ok(Number.isInteger(n)&&n>0&&n<=5000);
 const payload={dataSource:'tidb.production_reports.approved',yearMonth:'2026-12',processes:{},formulaSettings:{},diagnostics:{}};
 for(const code of PROCESS_CODES){payload.processes[code]=fixture(code,n).processes[code];payload.diagnostics[code]={reports:n};}
 global.gc?.();
 const baselineRss=process.memoryUsage().rss;
 const streaming=process.argv[2]==='streaming';
 const start=performance.now();
 const result=await buildMonthlySummaryWorkbookLocal({date:'2026-12-01',payload,streaming});
 console.log(JSON.stringify({streaming,reports:n*PROCESS_CODES.length,elapsedMs:Math.round(performance.now()-start),bytes:result.buffer.length,baselineRssBytes:baselineRss,peakRssBytes:process.resourceUsage().maxRSS*1024,endRssBytes:process.memoryUsage().rss}));
}
if(process.argv[2])worker().catch(e=>{console.error(e);process.exitCode=1;});
else {
 const results=[];
 for(const mode of ['document','streaming','streaming','document']){
  const child=spawnSync(process.execPath,['--expose-gc',__filename,mode],{encoding:'utf8',timeout:120000});
  if(child.error||child.status!==0)throw Error(String(child.error||child.stderr||child.status));
  const result=JSON.parse(child.stdout.trim());results.push(result);console.log(JSON.stringify(result));
 }
 const summary=[false,true].map(streaming=>{
  const runs=results.filter(r=>r.streaming===streaming);
  return {streaming,maxMs:Math.max(...runs.map(r=>r.elapsedMs)),maxPeakRssBytes:Math.max(...runs.map(r=>r.peakRssBytes)),bytes:runs[0].bytes};
 });
 console.log(JSON.stringify({success:true,summary,note:'Independent cold processes; generation only, not GUI or NAS'},null,2));
}
