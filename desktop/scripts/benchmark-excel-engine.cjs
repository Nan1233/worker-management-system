'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {performance}=require('node:perf_hooks');
const ExcelJS=require('exceljs');
const {buildWorkerSplit,PROCESS_CODES}=require('../electron/excelExportContractPatch.v6.cjs');
const date='2026-12-01';
function fixture(code,n){
 const reports=Array.from({length:n},(_,i)=>{
  const day=String(i%31+1).padStart(2,'0');
  return {id:i+1,process_code:code,dataSource:'production_reports',isApprovedDatabaseRecord:true,status:'approved',work_date:'2026-12-'+day,entry_date:'2026-12-'+day,submitted_at:'2026-12-'+day+' 08:00:00',worker_code:String(100+i%40),full_name:'Synthetic worker '+(i%40),shift:['A','B','C','D'][i%4],operation_type:'CUT',operation_mode:'PRODUCT',machine_no:'M-01',product_code:'SYNTHETIC',product_name:'SYNTHETIC',training_percent:100,standard_output:100,total_time:8,actual_time:8,deduction_time:0,tt_ok:100,tt_ng:2,actual_output:102,deductions:[],defects:[],machineLines:[]};
 });
 return {dataSource:'tidb.production_reports.approved',yearMonth:'2026-12',partialProcessData:true,selectedProcessCodes:[code],processes:{[code]:{processCode:code,processName:code,reports,deductionTypes:[],defectTypes:[]}},formulaSettings:{}};
}
async function main(){
 const codes=(process.env.KTC_BENCH_CODES||PROCESS_CODES.join(',')).split(',');assert.ok(codes.every(c=>PROCESS_CODES.includes(c)));
 const sizes=(process.env.KTC_BENCH_SIZES||'100,500,1000,5000').split(',').map(Number);assert.ok(sizes.every(n=>[100,500,1000,5000].includes(n)));
 const results=[];let failed=false;
 const output=path.resolve(__dirname,'../../validation-artifacts/excel-engine-benchmark.json');
 await fs.mkdir(path.dirname(output),{recursive:true});
 for(const code of codes)for(const n of sizes){
  const stages=[];const start=performance.now();
  let record;
  try{
   const result=await buildWorkerSplit({appPath:path.resolve(__dirname,'..'),date,payload:fixture(code,n),onStageTiming:d=>{stages.push(d);}});
   const elapsedMs=performance.now()-start;
   assert.equal(result.processes.length,1);assert.equal(result.summary,null);
   const file=result.processes[0];assert.equal(file.reportCount,n);
   const v=performance.now();const wb=new ExcelJS.Workbook();await wb.xlsx.load(file.buffer);
   assert.ok(wb.worksheets.length);
   record={code,reports:n,success:true,elapsedMs:Math.round(elapsedMs),verifyMs:Math.round(performance.now()-v),bytes:file.buffer.length,stages};
  }catch(e){failed=true;record={code,reports:n,success:false,error:String(e.message).slice(0,300),stages};}
  results.push(record);console.log(JSON.stringify(record));
  await fs.writeFile(output,JSON.stringify({kind:'synthetic-engine-only-not-e2e',excludes:['API','database','UI','NAS','cell-level parity'],results},null,2));
  if(!record.success)break;
 }
 if(failed)process.exitCode=1;
}
module.exports={fixture};
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
