'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const ExcelJS=require('exceljs');
const {fixture}=require('../scripts/benchmark-excel-engine.cjs');
const {buildWorkerSplit}=require('../electron/excelExportContractPatch.v6.cjs');
const {buildInWorker}=require('../electron/excelExportWorker.cjs');
test('isolated worker preserves workbook content and layout',async()=>{
 const options={appPath:path.resolve(__dirname,'..'),date:'2026-12-01',payload:fixture('GC',100)};
 const direct=await buildWorkerSplit(options);
 const stages=[];
 const isolated=await buildInWorker({...options,onStageTiming:d=>stages.push(d)});
 assert.equal(isolated.expectedFileCount,direct.expectedFileCount);
 assert.equal(isolated.summary,null);
 assert.equal(isolated.processes.length,1);
 assert.ok(stages.some(d=>d.processCode==='GC'));
 const a=direct.processes[0],b=isolated.processes[0];
 assert.equal(b.fileName,a.fileName);assert.equal(b.reportCount,a.reportCount);assert.ok(Buffer.isBuffer(b.buffer));
 const old=new ExcelJS.Workbook(),next=new ExcelJS.Workbook();
 await old.xlsx.load(a.buffer);await next.xlsx.load(b.buffer);
 assert.deepEqual(next.worksheets.map(s=>s.name),old.worksheets.map(s=>s.name));
 for(const sheet of old.worksheets){
  const other=next.getWorksheet(sheet.name);
  assert.equal(other.rowCount,sheet.rowCount);
  assert.equal(other.columnCount,sheet.columnCount);
  assert.deepEqual(other.model.merges,sheet.model.merges);
  assert.deepEqual(other.views,sheet.views);
  assert.deepEqual(other.pageSetup,sheet.pageSetup);
  sheet.eachRow((row,r)=>row.eachCell({includeEmpty:true},(cell,c)=>{
   const actual=other.getRow(r).getCell(c);
   for(const field of ['value','numFmt','font','fill','border','alignment','protection','dataValidation'])
    {
      let av=actual[field],ev=cell[field];
      if(field==='value'&&sheet.name==='_KTC_SYNC'&&cell.address==='A1'){
       av=JSON.parse(av);ev=JSON.parse(ev);
       assert.ok(Number.isFinite(Date.parse(av.generatedAt)));
       assert.ok(Number.isFinite(Date.parse(ev.generatedAt)));
       delete av.generatedAt;delete ev.generatedAt;
      }
      assert.deepEqual(av,ev,sheet.name+'!'+cell.address+' '+field);
    }
  }));
 }
});
test('isolated worker rejects invalid source and timeout',async()=>{
 const options={appPath:path.resolve(__dirname,'..'),date:'2026-12-01',payload:fixture('GC',100)};
 await assert.rejects(buildInWorker({...options,payload:{...options.payload,dataSource:'invalid'}}));
 await assert.rejects(buildInWorker({...options,timeoutMs:1}),/timeout/);
});
