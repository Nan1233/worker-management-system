'use strict';
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const ExcelJS=require('exceljs');
const {fixture}=require('./benchmark-excel-engine.cjs');
const {PROCESS_CODES}=require('../electron/excelExportContractPatch.v6.cjs');
const {buildMonthlySummaryWorkbookLocal}=require('../electron/monthlyWorkbookLocal.cjs');
async function main(){
 const n=Number(process.env.KTC_SUMMARY_ROWS||100);
 assert.ok(Number.isInteger(n)&&n>0&&n<=5000);
 const payload={dataSource:'tidb.production_reports.approved',yearMonth:'2026-12',processes:{},formulaSettings:{},diagnostics:{}};
 for(const code of PROCESS_CODES){payload.processes[code]=fixture(code,n).processes[code];payload.diagnostics[code]={reports:n};}
 const results=[],books=[];
 for(const streaming of [false,true]){
  global.gc?.();const start=performance.now();
  const result=await buildMonthlySummaryWorkbookLocal({date:'2026-12-01',payload,streaming});
  results.push({streaming,elapsedMs:Math.round(performance.now()-start),bytes:result.buffer.length,heapUsed:process.memoryUsage().heapUsed});
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(result.buffer);books.push(wb);
 }
 const [a,b]=books;
 assert.deepEqual(b.worksheets.map(s=>s.name),a.worksheets.map(s=>s.name));
 for(const old of a.worksheets){
  const next=b.getWorksheet(old.name);
  assert.equal(next.rowCount,old.rowCount,old.name+' rows');
  assert.deepEqual(next.model.merges,old.model.merges,old.name+' merges');
  assert.deepEqual(next.views,old.views,old.name+' views');
  for(const key of ['orientation','fitToPage','fitToWidth','fitToHeight'])assert.equal(next.pageSetup[key],old.pageSetup[key],old.name+' '+key);
  for(let c=1;c<=old.columnCount;c++)assert.equal(next.getColumn(c).width,old.getColumn(c).width,old.name+' width '+c);
  old.eachRow((row,r)=>row.eachCell({includeEmpty:true},(cell,c)=>{
   const other=next.getRow(r).getCell(c),label=old.name+'!'+cell.address;
   if(!(old.name==='BÌA'&&r===13&&c>=6&&c<=10))assert.deepEqual(other.value,cell.value,label+' value');
   for(const field of ['numFmt','font','fill','border','alignment','protection'])assert.deepEqual(other[field],cell[field],label+' '+field);
  }));
 }
 console.log(JSON.stringify({success:true,reports:PROCESS_CODES.length*n,results,note:'heapUsed is an instantaneous sample, not isolated peak RSS'},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
