'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const ExcelJS=require('exceljs');
const {buildProcessWorkbookLocal}=require('../electron/monthlyWorkbookLocal.cjs');
const {readExcelChanges}=require('../electron/excelDbSync.cjs');
const date='2026-12-01';
const fixture=code=>({id:91001,process_code:code,status:'approved',operation_mode:'MACHINE',dataSource:'production_reports',isApprovedDatabaseRecord:true,work_date:date,updated_at:'2026-12-02T01:00:00.000Z',worker_code:'SYNTH',full_name:'Synthetic',machine_no:'M1',product_name:'P1',shift:'A',total_time:2,actual_time:2,deduction_time:0,standard_output:100,training_percent_snapshot:100,tt_ok:100,tt_ng:0,actual_output:100,deductions:[],defects:[],machineLines:[{id:92001,machine_code:'M1',product_code:'P1',machine_time_hours:2.5,deduction_time_hours:.5,standard_output:100},{id:92002,machine_code:'M2',product_code:'P1',machine_time_hours:2,deduction_time_hours:0,standard_output:100},{id:92003,machine_code:'M3',product_code:'P1',machine_time_hours:2,deduction_time_hours:null,standard_output:null},{id:92004,machine_code:'M4',product_code:'P1',machine_time_hours:null,deduction_time_hours:0,standard_output:0}]});
async function build(code,report){
 const payload={yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{[code]:{reports:[report]}}};
 const result=await buildProcessWorkbookLocal({date,payload,processCode:code});
 const book=new ExcelJS.Workbook();await book.xlsx.load(result.buffer);return book;
}
function visible(book){const meta=JSON.parse(book.getWorksheet('_KTC_SYNC').getCell('A1').value);delete meta.generatedAt;const sheet=book.getWorksheet(meta.sheetName);const cells=[];sheet.eachRow(r=>r.eachCell(c=>cells.push([c.address,c.value,c.numFmt])));return {meta,cells,original:JSON.parse(book.getWorksheet('_KTC_SYNC').getCell('D3').value)};}
test('MAI audit metadata retains independent line facts NULL/0 and repeated exports; ignored by sync',async()=>{
 const report=fixture('MAI'),original=structuredClone(report);
 const a=await build('MAI',report),b=await build('MAI',report);
 assert.deepEqual(report,original);
 for(const book of [a,b]){
  const sheets=book.worksheets.filter(s=>s.name==='_KTC_MAI_MACHINE_LINES');assert.equal(sheets.length,1);
  const sheet=sheets[0];assert.equal(sheet.state,'veryHidden');assert.equal(sheet.rowCount,5);
  assert.deepEqual([2,3,4,5].map(i=>Array.from({length:8},(_,j)=>sheet.getRow(i).getCell(j+1).value)),[[91001,92001,'M1','P1',2.5,.5,2,100],[91001,92002,'M2','P1',2,0,2,100],[91001,92003,'M3','P1',2,null,null,null],[91001,92004,'M4','P1',null,0,null,0]]);
 }
 assert.deepEqual(visible(a),visible(b));
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-mai-audit-'));
 try{
  const modern=path.join(dir,'modern.xlsx'),legacy=path.join(dir,'legacy.xlsx'),changed=path.join(dir,'changed.xlsx');
  await a.xlsx.writeFile(modern);
  a.getWorksheet('_KTC_MAI_MACHINE_LINES').getCell('F2').value=99;await a.xlsx.writeFile(changed);
  a.removeWorksheet(a.getWorksheet('_KTC_MAI_MACHINE_LINES').id);await a.xlsx.writeFile(legacy);
  const results=await Promise.all([modern,legacy,changed].map(file=>readExcelChanges(file,{readOnly:true})));
  for(const result of results){assert.equal(result.managed,true);assert.deepEqual(result.changes,[]);}
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('DO does not gain MAI metadata; legacy MAI without lines remains readable',async()=>{
 const d=await build('DO',fixture('DO'));assert.equal(d.getWorksheet('_KTC_MAI_MACHINE_LINES'),undefined);
 const report=fixture('MAI');delete report.machineLines;
 const a=await build('MAI',report);assert.equal(a.getWorksheet('_KTC_MAI_MACHINE_LINES').rowCount,1);
 assert.equal(a.getWorksheet('_KTC_SYNC').rowCount,3);
});

test('sync text normalization is field-specific; numeric missing and zero stay distinct',()=>{
 const {fieldValue}=require('../electron/excelDbSync.cjs')._private;
 for(const code of ['MAI','DO','GC','K1','K2','XLBV','CAN','EP','SX3']){
  for(const field of ['operation_type','operation_mode','machine_no','product_name']){
   assert.equal(fieldValue(field,'',code),null);assert.equal(fieldValue(field,null,code),null);
  }
  assert.equal(fieldValue('operation_type','Cắt',code),'CUT');
  assert.equal(fieldValue('operation_type','Lồng',code),'NEST');
  assert.notEqual(fieldValue('operation_type','CUT',code),fieldValue('operation_type','NEST',code));
  assert.notEqual(fieldValue('machine_no','M1',code),fieldValue('machine_no','M2',code));
  assert.notEqual(fieldValue('actual_time',null,code),fieldValue('actual_time',0,code));
  assert.notEqual(fieldValue('training_percent',null,code),fieldValue('training_percent',0,code));
 }
});
