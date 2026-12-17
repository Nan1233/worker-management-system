'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {reconcileProductionSnapshot}=require('../services/productionReconciliationService');

// Styled empty cells can extend past the fixed business data contract.
function assertGcBusinessRow(sheet,n,worker,ok,ng){
 const {LAST_COLUMN,PRODUCT_COLUMN,DATE_COLUMN}=require('../services/commonProcessExcelColumns');
 assert.strictEqual(LAST_COLUMN,53);
 const row=sheet.getRow(n);
 assert.strictEqual(typeof row.getCell(1).value,'number');
 assert.strictEqual(String(row.getCell(2).value),worker);
 assert.strictEqual(row.getCell(PRODUCT_COLUMN).value,'PX');
 assert.ok(row.getCell(DATE_COLUMN).value instanceof Date);
 assert.strictEqual(row.getCell(52).value,ok);
 assert.strictEqual(row.getCell(53).value,ng);
 row.eachCell({includeEmpty:false},(cell,col)=>{
  assert.ok(col<=LAST_COLUMN||cell.value===null,'Unexpected business value at column '+col);
 });
}

function fixture(){
 const dims={work_date:'2026-12-16',shift:'A',process_id:1,worker_id:501,machine_code:'5',product_code:'PX'};
 return {
  reports:[{report_id:10,actual_output:100,tt_ok:95,tt_ng:5,worker_hours:4,worker_deduction_hours:0,...dims}],
  approvedReports:[{report_id:10,actual_output:100,tt_ok:95,tt_ng:5,worker_hours:4,worker_deduction_hours:0,...dims}],
  machineLines:[{report_id:10,machine_code:'5',product_code:'PX',machine_time_hours:4,counted_output:100,maximum_output:100}],
  approvedMachineLines:[{report_id:10,machine_code:'5',product_code:'PX',machine_time_hours:4,counted_output:100,maximum_output:100}],
  defects:[{report_id:10,defect_type_id:77,quantity:5}],
  persistedDefects:[{report_id:10,defect_type_id:77,quantity:5}],
  deductions:[{report_id:10,deduction_type_id:56,hours:0}],
  persistedDeductions:[{report_id:10,deduction_type_id:56,hours:0}],
  machineEvents:[{event_id:700,machine_time_hours:4,physical_deduction_hours:0,physical_ok_quantity:95,physical_ng_quantity:5,physical_total_output:100}],
  linkedMachineEvents:[{event_id:700,machine_time_hours:4,physical_deduction_hours:0,physical_ok_quantity:95,physical_ng_quantity:5,physical_total_output:100}],
  accountingSnapshots:[{snapshot_id:800,machine_hours:4,worker_hours:4,machine_deduction_hours:0,worker_deduction_hours:0,actual_output:100,planned_output:100,score:25,...dims}],
  monthlyAccountingSnapshots:[{snapshot_id:800,machine_hours:4,worker_hours:4,machine_deduction_hours:0,worker_deduction_hours:0,actual_output:100,planned_output:100,score:25,...dims}],
  monthlySummary:[{actual_output:100,...dims}],
  excelRows:[{actual_output:100,...dims}]
 };
}
test('reconciliation accepts consistent report-to-Excel fixture and preserves zero',()=>{
 const result=reconcileProductionSnapshot(fixture());
 assert.equal(result.success,true);assert.equal(result.finding_count,0);
});
test('reconciliation detects missing and duplicate approved reports',()=>{
 const f=fixture();f.approvedReports=[];f.reports.push({...f.reports[0]});
 const result=reconcileProductionSnapshot(f);
 assert.ok(result.findings.some(x=>x.type==='MISSING'&&x.dataset==='reports'));
 assert.ok(result.findings.some(x=>x.type==='DUPLICATE'&&x.dataset==='reports'));
});
test('reconciliation detects machine-event omission and incorrect physical time',()=>{
 const f=fixture();f.linkedMachineEvents=[];f.machineEvents[0].machine_time_hours=5;
 const result=reconcileProductionSnapshot(f);
 const missing=result.findings.find(x=>x.type==='MISSING'&&x.dataset==='machine_events');
 assert.ok(missing);
 assert.deepEqual(missing.identity,{event_id:'700'});
});
test('reconciliation distinguishes NULL from zero in persisted deductions and snapshots',()=>{
 const f=fixture();f.persistedDeductions[0].hours=null;f.monthlyAccountingSnapshots[0].worker_hours=null;
 const result=reconcileProductionSnapshot(f);
 assert.ok(result.findings.some(x=>x.type==='NULL_MISMATCH'&&x.dataset==='deductions'));
 assert.ok(result.findings.some(x=>x.type==='NULL_MISMATCH'&&x.dataset==='accounting_snapshots'));
});
test('reconciliation detects defect, deduction, accounting and Excel value drift',()=>{
 const f=fixture();f.persistedDefects[0].quantity=4;f.persistedDeductions[0].hours=1;
 f.monthlyAccountingSnapshots[0].machine_hours=3;f.excelRows[0].actual_output=99;
 const result=reconcileProductionSnapshot(f);
 for(const dataset of ['defects','deductions','accounting_snapshots','excel_output'])
  assert.ok(result.findings.some(x=>x.dataset===dataset&&x.type==='VALUE_MISMATCH'),dataset);
});
test('reconciliation rejects non-numeric metrics rather than silently coercing',()=>{
 const f=fixture();f.approvedReports[0].actual_output='?';
 assert.throws(()=>reconcileProductionSnapshot(f),{code:'RECONCILIATION_NUMBER_INVALID'});
});

test('reconciliation flags duplicate Excel identities even when summed values appear equal',()=>{
 const f=fixture();Object.assign(f.excelRows[0],{report_id:10,machine_line_id:20,event_id:700});f.excelRows.push({...f.excelRows[0],actual_output:0});
 const result=reconcileProductionSnapshot(f);
 assert.ok(result.findings.some(x=>x.type==='DUPLICATE'&&x.dataset==='excel_output'));
});

test('missing Excel row with NULL output is not equivalent to an existing NULL row',()=>{
 const f=fixture();
 f.accountingSnapshots[0].actual_output=null;
 f.monthlyAccountingSnapshots[0].actual_output=null;
 f.monthlySummary[0].actual_output=null;
 f.excelRows=[];
 const result=reconcileProductionSnapshot(f);
 assert.equal(result.success,false);
 assert.ok(result.findings.some(x=>x.type==='MISSING'&&x.dataset==='excel_output'));
});

test('workbook adapter reads serialized common-layout cells independently of snapshot quantities',async()=>{
 const ExcelJS=require('exceljs');
 const {workbookRows}=require('../services/productionReconciliationAdapters');
 const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Cắt lồng');
 const row=sheet.getRow(3);
 for(const [col,value] of [[1,1],[2,'501'],[4,'5'],[5,'A'],[27,'PX'],[29,0],[31,new Date('2026-12-16T00:00:00Z')],[7,4],[10,0],[52,0],[53,0]])row.getCell(col).value=value;
 const metadata=book.addWorksheet('_KTC_RECONCILE_V1');
 metadata.addRow(['sheet','excel_row','report_id','worker_id','process_id','machine_line_id','machine_event_id']);
 metadata.addRow(['Cắt lồng',3,10,501,1,null,null]);
 const expected=[{sheet:'Cắt lồng',worker_code:'501',worker_id:999,process_id:9,actual_output:100}];
 const rows=await workbookRows(await book.xlsx.writeBuffer(),expected);
 assert.equal(rows.length,1);assert.equal(rows[0].actual_output,0);assert.equal(rows[0].worker_id,501);assert.equal(rows[0].worker_deduction_hours,0);
 row.getCell(29).value=null;
 assert.equal((await workbookRows(await book.xlsx.writeBuffer(),expected))[0].actual_output,null);
 metadata.addRow(['Cắt lồng',3,10,501,1,null,null]);
 await assert.rejects(workbookRows(await book.xlsx.writeBuffer(),expected),{code:'RECONCILIATION_METADATA_DUPLICATE'});
 metadata.spliceRows(3,1);
 metadata.getRow(2).getCell(2).value=99;
 await assert.rejects(workbookRows(await book.xlsx.writeBuffer(),expected),{code:'RECONCILIATION_METADATA_ORPHAN'});
 book.removeWorksheet(metadata.id);
 await assert.rejects(workbookRows(await book.xlsx.writeBuffer(),expected),{code:'RECONCILIATION_METADATA_REQUIRED'});
});

test('production exporter round-trip detects changed worker metrics and unexpected process rows',async(t)=>{
 const fs=require('node:fs/promises');
 const os=require('node:os');
 const path=require('node:path');
 const ExcelJS=require('exceljs');
 const settings=require('../services/formulaSettingsService');
 t.after(()=>require('../config/db').closePool());
 t.mock.method(settings,'getSettingsMapsForDates',async dates=>new Map(dates.map(date=>[date,{}])));
 const {buildCommonProcessMonthlyWorkbook}=require('../services/commonProcessMonthlyExcelService');
 const {reconcileWorkbook}=require('../services/productionReconciliationAdapters');
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-reconcile-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const reports=[{id:10,worker_id:501,worker_code:'501',process_id:1,process_code:'GC',
  process_name:'Gia công',machineAccounting:{grossHours:4,netHours:4,deductionHours:0,deductions:[]},work_date:'2026-12-16',shift:'A',machine_no:'5',product_name:'PX',
  total_time:4,actual_time:4,deduction_time:0,actual_output:100,tt_ok:95,tt_ng:5,
  standard_output:25,training_percent_snapshot:100,deductions:[],defects:[]}];
 const target={folder,filePath:path.join(folder,'fixture.xlsx'),metadataPath:path.join(folder,'fixture.json'),fileName:'fixture.xlsx'};
 await buildCommonProcessMonthlyWorkbook(structuredClone(reports),'2026-12',{persistence:{getMonthlyTarget:()=>target}});
 const buffer=await fs.readFile(target.filePath);
 const snapshot=fixture();
 snapshot.machineEvents=[]; snapshot.linkedMachineEvents=[];
 Object.assign(snapshot,{expectedReportDetails:[],expectedMachineLineDetails:[],expectedLegacyMachineDeductions:[]});
 assert.deepEqual((await reconcileWorkbook({reports,snapshot,buffer})).findings,[]);
 const book=new ExcelJS.Workbook();
 await book.xlsx.load(buffer);
 const metadata=book.getWorksheet('_KTC_RECONCILE_V1');
 assert.ok(metadata);
 assert.equal(metadata.state,'veryHidden');
 assert.deepEqual(metadata.getRow(1).values.slice(1),['sheet','excel_row','report_id','worker_id','process_id','machine_line_id','machine_event_id']);
 assert.deepEqual(Array.from({length:7},(_,i)=>metadata.getRow(2).getCell(i+1).value),['Cắt lồng',3,10,501,1,null,null]);
 assert.equal(metadata.actualRowCount,2);
 const machineMetadata=book.getWorksheet('_KTC_MACHINE_EVENTS_V1');
 assert.ok(machineMetadata);
 assert.equal(machineMetadata.state,'veryHidden');
 assert.equal(machineMetadata.getRow(1).cellCount,4);
 assert.deepEqual(machineMetadata.getRow(1).values.slice(1),[
  'machine_event_id','machine_hours','machine_deduction_hours','machine_net_hours'
 ]);
 const sheet=book.getWorksheet('Cắt lồng');
 assert.equal(sheet.state,'visible');
 assert.equal(sheet.getRow(3).cellCount,53);
 assert.equal(sheet.getRow(3).getCell(54).value,null);
 sheet.getRow(3).getCell(7).value=3;
 sheet.getRow(3).getCell(52).value=94;
 const changed=await reconcileWorkbook({reports,snapshot,buffer:await book.xlsx.writeBuffer()});
 for(const field of ['worker_hours','tt_ok'])
  assert.ok(changed.findings.some(x=>x.dataset==='excel_worker_metrics'&&x.field===field&&x.type==='VALUE_MISMATCH'),field);
 const other=book.getWorksheet('TT Mài');
 const row=other.getRow(4);
 for(const [col,value] of [[1,1],[2,'999'],[4,'9'],[5,'A'],[27,'PX'],[29,0],[31,new Date('2026-12-16T00:00:00Z')]])row.getCell(col).value=value;
 await assert.rejects(reconcileWorkbook({reports,snapshot,buffer:await book.xlsx.writeBuffer()}),{code:'RECONCILIATION_METADATA_ROW_REQUIRED'});
 metadata.addRow(['TT Mài',4,99,999,2,null,null]);
 const unexpected=await reconcileWorkbook({reports,snapshot,buffer:await book.xlsx.writeBuffer()});
 assert.ok(unexpected.findings.some(x=>x.type==='UNEXPECTED'&&x.dataset==='excel_output'));
});

test('production exporter round-trip preserves one physical machine event metadata row',async(t)=>{
 const fs=require('node:fs/promises');
 const os=require('node:os');
 const path=require('node:path');
 const ExcelJS=require('exceljs');
 const settings=require('../services/formulaSettingsService');
 t.after(()=>require('../config/db').closePool());
 t.mock.method(settings,'getSettingsMapsForDates',async dates=>new Map(dates.map(date=>[date,{}])));
 const {buildCommonProcessMonthlyWorkbook}=require('../services/commonProcessMonthlyExcelService');
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-reconcile-event-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const reports=[{id:10,worker_id:501,worker_code:'501',process_id:1,process_code:'GC',
  process_name:'Gia công',operation_mode:'MACHINE',work_date:'2026-12-16',shift:'A',
  machine_no:'5',product_name:'PX',total_time:4,actual_time:4,deduction_time:0,
  actual_output:100,tt_ok:95,tt_ng:5,standard_output:25,training_percent_snapshot:100,
  deductions:[],defects:[],
  machineLines:[{id:20,machine_event_id:101,machine_code:'5',product_code:'PX',
   machine_time_hours:4,excel_machine_time_hours:4,deduction_time_hours:0,
   standard_output:25,ok_quantity:95,ng_quantity:5,deductions_json:'[]',defects_json:'[]'}],
  eventLines:[{id:101,machine_time_hours:4,physical_deduction_hours:1}]}];
 const target={folder,filePath:path.join(folder,'fixture.xlsx'),metadataPath:path.join(folder,'fixture.json'),fileName:'fixture.xlsx'};
 await buildCommonProcessMonthlyWorkbook(structuredClone(reports),'2026-12',{persistence:{getMonthlyTarget:()=>target}});
 const book=new ExcelJS.Workbook();
 await book.xlsx.load(await fs.readFile(target.filePath));
 const metadata=book.getWorksheet('_KTC_MACHINE_EVENTS_V1');
 assert.ok(metadata);
 assert.strictEqual(metadata.actualRowCount,2);
 assert.strictEqual(metadata.rowCount,2);
 assert.deepStrictEqual(metadata.getRow(2).values.slice(1),[101,4,1,3]);
});

test('production exporter round-trip preserves two workers sharing one physical machine event',async(t)=>{
 const fs=require('node:fs/promises');
 const os=require('node:os');
 const path=require('node:path');
 const ExcelJS=require('exceljs');
 const settings=require('../services/formulaSettingsService');
 t.after(()=>require('../config/db').closePool());
 t.mock.method(settings,'getSettingsMapsForDates',async dates=>new Map(dates.map(date=>[date,{}])));
 const {buildCommonProcessMonthlyWorkbook}=require('../services/commonProcessMonthlyExcelService');
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-reconcile-shared-event-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const reports=[{id:10,worker_id:501,worker_code:'501',process_id:1,process_code:'GC',
  process_name:'Gia công',operation_mode:'MACHINE',work_date:'2026-12-16',shift:'A',
  machine_no:'5',product_name:'PX',total_time:4,actual_time:4,deduction_time:0,
  actual_output:100,tt_ok:95,tt_ng:5,standard_output:25,training_percent_snapshot:100,
  deductions:[],defects:[],
  machineLines:[{id:20,machine_event_id:101,machine_code:'5',product_code:'PX',
   machine_time_hours:4,excel_machine_time_hours:4,deduction_time_hours:0,
   standard_output:25,ok_quantity:95,ng_quantity:5,deductions_json:'[]',defects_json:'[]'}],
  eventLines:[{id:101,machine_time_hours:4,physical_deduction_hours:1}]}];
 const second=structuredClone(reports[0]);
 second.id=11;
 second.worker_id=502;
 second.worker_code='502';
 second.machineLines[0].id=21;
 reports.push(second);
 const target={folder,filePath:path.join(folder,'fixture.xlsx'),metadataPath:path.join(folder,'fixture.json'),fileName:'fixture.xlsx'};
 await buildCommonProcessMonthlyWorkbook(structuredClone(reports),'2026-12',{persistence:{getMonthlyTarget:()=>target}});
 const book=new ExcelJS.Workbook();
 await book.xlsx.load(await fs.readFile(target.filePath));
 const metadata=book.getWorksheet('_KTC_MACHINE_EVENTS_V1');
 assert.ok(metadata);
 assert.strictEqual(metadata.actualRowCount,2);
 assert.strictEqual(metadata.rowCount,2);
 assert.deepStrictEqual(metadata.getRow(2).values.slice(1),[101,4,1,3]);
 const identities=book.getWorksheet('_KTC_RECONCILE_V1');
 assert.ok(identities);
 assert.strictEqual(identities.actualRowCount,3);
 const participants=[];
 identities.eachRow((row,index)=>{
  if(index===1)return;
  assert.strictEqual(row.getCell(1).value,'Cắt lồng');
  participants.push({
   excelRow:row.getCell(2).value,reportId:row.getCell(3).value,
   workerId:row.getCell(4).value,lineId:row.getCell(6).value,eventId:row.getCell(7).value
  });
 });
 participants.sort((a,b)=>a.reportId-b.reportId);
 assert.deepStrictEqual(participants.map(p=>[p.reportId,p.workerId,p.lineId,p.eventId]),[
  [10,501,20,101],[11,502,21,101]
 ]);
 const sheet=book.getWorksheet('Cắt lồng');
 assert.ok(sheet);
 const workerRows=[];
 sheet.eachRow(row=>{
  if(typeof row.getCell(1).value==='number')workerRows.push(row.number);
 });
 assert.strictEqual(workerRows.length,2);
 assert.deepStrictEqual(participants.map(p=>p.excelRow).sort((a,b)=>a-b),workerRows);
 assert.deepStrictEqual(participants.map(p=>String(sheet.getRow(p.excelRow).getCell(2).value)),['501','502']);
 const physicalSummary=book.getWorksheet('GC - Giờ máy vật lý');
 assert.ok(physicalSummary);
 const totals=[];
 physicalSummary.eachRow(row=>{
  if(row.getCell(1).value==='Tổng giờ máy trước khấu trừ')totals.push(row.getCell(2).value);
 });
 assert.deepStrictEqual(totals,[4]);
});

test('production exporter round-trip preserves independent physical events and shared participants',async(t)=>{
 const fs=require('node:fs/promises');
 const os=require('node:os');
 const path=require('node:path');
 const ExcelJS=require('exceljs');
 const settings=require('../services/formulaSettingsService');
 t.after(()=>require('../config/db').closePool());
 t.mock.method(settings,'getSettingsMapsForDates',async dates=>new Map(dates.map(date=>[date,{}])));
 const {buildCommonProcessMonthlyWorkbook}=require('../services/commonProcessMonthlyExcelService');
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-reconcile-multiple-events-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const reports=[{id:10,worker_id:501,worker_code:'501',process_id:1,process_code:'GC',
  process_name:'Gia công',operation_mode:'MACHINE',work_date:'2026-12-16',shift:'A',
  machine_no:'5',product_name:'PX',total_time:4,actual_time:4,deduction_time:0,
  actual_output:100,tt_ok:95,tt_ng:5,standard_output:25,training_percent_snapshot:100,
  deductions:[],defects:[],
  machineLines:[{id:20,machine_event_id:101,machine_code:'5',product_code:'PX',
   machine_time_hours:4,excel_machine_time_hours:4,deduction_time_hours:0,
   standard_output:25,ok_quantity:95,ng_quantity:5,deductions_json:'[]',defects_json:'[]'}],
  eventLines:[{id:101,machine_time_hours:4,physical_deduction_hours:1}]}];
 for(const [reportId,workerId,lineId,eventId,hours,deduction] of [
  [11,502,21,102,4,0.5],[12,503,22,102,4,0.5],[13,504,23,103,3,0]
 ]){
  const report=structuredClone(reports[0]);
  Object.assign(report,{id:reportId,worker_id:workerId,worker_code:String(workerId),total_time:hours,actual_time:hours});
  Object.assign(report.machineLines[0],{id:lineId,machine_event_id:eventId,machine_time_hours:hours,excel_machine_time_hours:hours});
  report.eventLines=[{id:eventId,machine_time_hours:hours,physical_deduction_hours:deduction}];
  reports.push(report);
 }
 const target={folder,filePath:path.join(folder,'fixture.xlsx'),metadataPath:path.join(folder,'fixture.json'),fileName:'fixture.xlsx'};
 await buildCommonProcessMonthlyWorkbook(structuredClone(reports),'2026-12',{persistence:{getMonthlyTarget:()=>target}});
 const book=new ExcelJS.Workbook();
 await book.xlsx.load(await fs.readFile(target.filePath));
 const metadata=book.getWorksheet('_KTC_MACHINE_EVENTS_V1');
 assert.ok(metadata);
 assert.strictEqual(metadata.actualRowCount,4);
 assert.strictEqual(metadata.rowCount,4);
 const events=[];
 metadata.eachRow((row,index)=>{
  if(index!==1)events.push(row.values.slice(1));
 });
 events.sort((a,b)=>a[0]-b[0]);
 assert.deepStrictEqual(events,[[101,4,1,3],[102,4,0.5,3.5],[103,3,0,3]]);
 assert.deepStrictEqual(parsePhysical(book).sort((a,b)=>a.machine_event_id-b.machine_event_id),events.map(([machine_event_id,machine_hours,machine_deduction_hours,machine_net_hours])=>({machine_event_id,machine_hours,machine_deduction_hours,machine_net_hours})).sort((a,b)=>a.machine_event_id-b.machine_event_id));
 assert.deepStrictEqual(events.reduce((sum,row)=>[
  sum[0]+row[1],sum[1]+row[2],sum[2]+row[3]
 ],[0,0,0]),[11,1.5,9.5]);
 const identities=book.getWorksheet('_KTC_RECONCILE_V1');
 assert.ok(identities);
 assert.strictEqual(identities.actualRowCount,5);
 const participants=[];
 identities.eachRow((row,index)=>{
  if(index===1)return;
  assert.strictEqual(row.getCell(1).value,'Cắt lồng');
  participants.push({
   excelRow:row.getCell(2).value,reportId:row.getCell(3).value,
   workerId:row.getCell(4).value,lineId:row.getCell(6).value,eventId:row.getCell(7).value
  });
 });
 participants.sort((a,b)=>a.reportId-b.reportId);
 assert.deepStrictEqual(participants.map(p=>[p.reportId,p.workerId,p.lineId,p.eventId]),[
  [10,501,20,101],[11,502,21,102],[12,503,22,102],[13,504,23,103]
 ]);
 const sheet=book.getWorksheet('Cắt lồng');
 assert.ok(sheet);
 const workerRows=[];
 sheet.eachRow(row=>{
  if(typeof row.getCell(1).value==='number')workerRows.push(row.number);
 });
 assert.strictEqual(workerRows.length,4);
 assert.deepStrictEqual(participants.map(p=>p.excelRow).sort((a,b)=>a-b),workerRows);
 assert.deepStrictEqual(participants.map(p=>String(sheet.getRow(p.excelRow).getCell(2).value)),['501','502','503','504']);
 const physicalSummary=book.getWorksheet('GC - Giờ máy vật lý');
 assert.ok(physicalSummary);
 const totals=[];
 physicalSummary.eachRow(row=>{
  if(row.getCell(1).value==='Tổng giờ máy trước khấu trừ')totals.push(row.getCell(2).value);
 });
 assert.deepStrictEqual(totals,[11]);
 const {reconcileWorkbook}=require('../services/productionReconciliationAdapters');
 const machineEvents=[
  {event_id:101,machine_time_hours:4,physical_deduction_hours:1},
  {event_id:102,machine_time_hours:4,physical_deduction_hours:0.5},
  {event_id:103,machine_time_hours:3,physical_deduction_hours:0}
 ];
 const monthlySummary=[501,502,503,504].map(worker_id=>({work_date:'2026-12-16',shift:'A',process_id:1,worker_id,machine_code:'5',product_code:'PX',actual_output:100}));
 const snapshot={machineEvents,linkedMachineEvents:structuredClone(machineEvents),monthlySummary,accountingSnapshots:monthlySummary.map((row,i)=>({...row,snapshot_id:800+i}))};
 snapshot.monthlyAccountingSnapshots=structuredClone(snapshot.accountingSnapshots);
 Object.assign(snapshot,{expectedReportDetails:[],expectedMachineLineDetails:[],expectedLegacyMachineDeductions:[]});
 const reconcile=async()=>reconcileWorkbook({reports,snapshot,buffer:await book.xlsx.writeBuffer()});
 assert.deepStrictEqual((await reconcile()).findings,[]);
 const eventRow=metadata.getRow(2);
 const eventId=eventRow.getCell(1).value;
 for(const [col,field] of [[2,'machine_hours'],[3,'machine_deduction_hours'],[4,'machine_net_hours']]){
  const old=eventRow.getCell(col).value;
  eventRow.getCell(col).value=old+1;
  assert.ok((await reconcile()).findings.some(f=>f.dataset==='excel_physical_machine_metrics'&&f.type==='VALUE_MISMATCH'&&f.field===field&&f.identity.machine_event_id===String(eventId)));
  eventRow.getCell(col).value=null;
  assert.ok((await reconcile()).findings.some(f=>f.dataset==='excel_physical_machine_metrics'&&f.type==='NULL_MISMATCH'&&f.field===field));
  eventRow.getCell(col).value=old;
 }
 // Find explicit zero independently of exporter row order.
 const zeroEvent=metadata.getRows(2,3).find(row=>row.getCell(1).value===103);
 assert.strictEqual(zeroEvent.getCell(3).value,0);
 zeroEvent.getCell(3).value=null;
 assert.ok((await reconcile()).findings.some(f=>f.type==='NULL_MISMATCH'&&f.field==='machine_deduction_hours'&&f.identity.machine_event_id==='103'));
 zeroEvent.getCell(3).value=0;
 const saved=eventRow.values.slice(1);
 metadata.spliceRows(2,1);
 assert.ok((await reconcile()).findings.some(f=>f.type==='MISSING'&&f.dataset==='excel_physical_machine_metrics'));
 metadata.addRow(saved);
 metadata.addRow([999,1,0,1]);
 const extra=(await reconcile()).findings;
 assert.ok(extra.some(f=>f.type==='UNEXPECTED'&&f.dataset==='excel_physical_machine_metrics'));
 assert.ok(extra.some(f=>f.type==='UNEXPECTED'&&f.dataset==='excel_physical_machine_links'));
 metadata.spliceRows(metadata.rowCount,1);
 metadata.addRow(saved);
 await assert.rejects(reconcile(),{code:'RECONCILIATION_MACHINE_METADATA_DUPLICATE'});
 metadata.spliceRows(metadata.rowCount,1);
 const link=identities.getRow(2).getCell(7);
 const oldLink=link.value;link.value=999;
 assert.ok((await reconcile()).findings.some(f=>f.dataset==='excel_worker_metrics'&&f.type==='MISSING'));
 link.value=oldLink;
 const line=identities.getRow(2).getCell(6);
 const oldLine=line.value;
 line.value=null;
 assert.ok((await reconcile()).findings.some(f=>f.dataset==='excel_physical_machine_links'&&f.type==='VALUE_MISMATCH'&&f.field==='event_link'));
 line.value=oldLine;
 const process=identities.getRow(2).getCell(5);
 const oldProcess=process.value;
 process.value=2;
 assert.ok((await reconcile()).findings.some(f=>f.dataset==='excel_physical_machine_links'&&f.type==='VALUE_MISMATCH'&&f.field==='event_link'));
 process.value=oldProcess;
 assert.deepStrictEqual((await reconcile()).findings,[]);
 metadata.getRow(1).getCell(2).value='wrong';
 await assert.rejects(reconcile(),{code:'RECONCILIATION_MACHINE_METADATA_HEADER_INVALID'});
 book.removeWorksheet(metadata.id);
 await assert.rejects(reconcile(),{code:'RECONCILIATION_MACHINE_METADATA_REQUIRED'});

});

test('production exporter round-trip preserves physical NULL and zero without worker time fallback',async(t)=>{
 const fs=require('node:fs/promises');
 const os=require('node:os');
 const path=require('node:path');
 const ExcelJS=require('exceljs');
 const settings=require('../services/formulaSettingsService');
 t.after(()=>require('../config/db').closePool());
 t.mock.method(settings,'getSettingsMapsForDates',async dates=>new Map(dates.map(date=>[date,{}])));
 const {buildCommonProcessMonthlyWorkbook}=require('../services/commonProcessMonthlyExcelService');
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-reconcile-null-zero-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const reports=[
  [101,null,1],[102,0,0],[103,4,null],[104,4,0],[105,null,null]
 ].map(([eventId,hours,deduction],index)=>({
  id:10+index,worker_id:501+index,worker_code:String(501+index),process_id:1,process_code:'GC',
  process_name:'Gia công',operation_mode:'MACHINE',work_date:'2026-12-16',shift:'A',
  machine_no:'5',product_name:'PX',total_time:6,actual_time:5.5,deduction_time:0.5,
  actual_output:100,tt_ok:95,tt_ng:5,standard_output:25,training_percent_snapshot:100,
  deductions:[],defects:[],
  machineLines:[{id:20+index,machine_event_id:eventId,machine_code:'5',product_code:'PX',
   machine_time_hours:6,excel_machine_time_hours:hours,deduction_time_hours:0.5,
   standard_output:25,ok_quantity:95,ng_quantity:5,deductions_json:'[]',defects_json:'[]'}],
  eventLines:[{id:eventId,machine_time_hours:hours,physical_deduction_hours:deduction}]
 }));
 const target={folder,filePath:path.join(folder,'fixture.xlsx'),metadataPath:path.join(folder,'fixture.json'),fileName:'fixture.xlsx'};
 await buildCommonProcessMonthlyWorkbook(structuredClone(reports),'2026-12',{persistence:{getMonthlyTarget:()=>target}});
 const book=new ExcelJS.Workbook();
 await book.xlsx.load(await fs.readFile(target.filePath));
 const metadata=book.getWorksheet('_KTC_MACHINE_EVENTS_V1');
 assert.ok(metadata);
 assert.strictEqual(metadata.actualRowCount,6);
 assert.strictEqual(metadata.rowCount,6);
 const rows=[];
 metadata.eachRow((row,index)=>{
  if(index!==1)rows.push(row);
 });
 rows.sort((a,b)=>a.getCell(1).value-b.getCell(1).value);
 const expected=[
  [101,null,1,null],[102,0,0,0],[103,4,null,null],[104,4,0,4],[105,null,null,null]
 ];
 assert.strictEqual(rows.length,expected.length);
 for(let i=0;i<expected.length;i++){
  for(let col=1;col<=4;col++){
   assert.strictEqual(rows[i].getCell(col).value,expected[i][col-1],
    'Event '+expected[i][0]+' column '+col);
  }
 }
});

for(const [name,inputs,field] of [
 ['different physical hours',[[101,4,1],[101,5,1]],'hours'],
 ['different physical deductions',[[101,4,1],[101,4,2]],'deductions'],
 ['NULL versus zero physical hours',[[101,null,0],[101,0,0]],'hours'],
 ['NULL versus zero physical deductions',[[101,4,null],[101,4,0]],'deductions']
]){
 test('production exporter rejects conflicting physical machine metadata: '+name,async(t)=>{
 const fs=require('node:fs/promises');
 const os=require('node:os');
 const path=require('node:path');
 const settings=require('../services/formulaSettingsService');
 t.after(()=>require('../config/db').closePool());
 t.mock.method(settings,'getSettingsMapsForDates',async dates=>new Map(dates.map(date=>[date,{}])));
 const {buildCommonProcessMonthlyWorkbook}=require('../services/commonProcessMonthlyExcelService');
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-reconcile-conflict-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const reports=inputs.map(([eventId,hours,deduction],index)=>({
  id:10+index,worker_id:501+index,worker_code:String(501+index),process_id:1,process_code:'GC',
  process_name:'Gia công',operation_mode:'MACHINE',work_date:'2026-12-16',shift:'A',
  machine_no:'5',product_name:'PX',total_time:6,actual_time:5.5,deduction_time:0.5,
  actual_output:100,tt_ok:95,tt_ng:5,standard_output:25,training_percent_snapshot:100,
  deductions:[],defects:[],
  machineLines:[{id:20+index,machine_event_id:eventId,machine_code:'5',product_code:'PX',
   machine_time_hours:6,excel_machine_time_hours:hours,deduction_time_hours:0.5,
   standard_output:25,ok_quantity:95,ng_quantity:5,deductions_json:'[]',defects_json:'[]'}],
  eventLines:[{id:eventId,machine_time_hours:hours,physical_deduction_hours:deduction}]
 }));
 const target={folder,filePath:path.join(folder,'fixture.xlsx'),metadataPath:path.join(folder,'fixture.json'),fileName:'fixture.xlsx'};
 assert.deepStrictEqual(await fs.readdir(folder),[]);
 await assert.rejects(
  buildCommonProcessMonthlyWorkbook(structuredClone(reports),'2026-12',{persistence:{getMonthlyTarget:()=>target}}),
  error=>{
   assert.match(error.message,/Conflicting physical machine metadata for event 101:/);
   const index=field==='hours'?1:2;
   const forward=field+' '+inputs[0][index]+' vs '+inputs[1][index];
   const reverse=field+' '+inputs[1][index]+' vs '+inputs[0][index];
   assert.ok(error.message.includes(forward)||error.message.includes(reverse),error.message);
   return true;
  }
 );
 await assert.rejects(fs.stat(target.filePath),{code:'ENOENT'});
 await assert.rejects(fs.stat(target.metadataPath),{code:'ENOENT'});
 assert.deepStrictEqual(await fs.readdir(folder),[]);
 });
}

// Parser-only fixtures exercise untrusted workbook cells independently of expected reports.
const physicalHeaders=['machine_event_id','machine_hours','machine_deduction_hours','machine_net_hours'];
function physicalParserFixture(headers=physicalHeaders,rows=[]){
 const ExcelJS=require('exceljs');
 const book=new ExcelJS.Workbook();
 const sheet=book.addWorksheet('_KTC_MACHINE_EVENTS_V1');
 sheet.state='veryHidden';
 sheet.addRow(headers);
 for(const row of rows)sheet.addRow(row);
 return book;
}
function parsePhysical(book){
 return require('../services/productionReconciliationAdapters').parsePhysicalMachineMetadata(book);
}
test('physical parser round-trip preserves independent values including NULL and zero',async()=>{
 const ExcelJS=require('exceljs');
 const book=physicalParserFixture(physicalHeaders,[[101,4,1,3],[102,0,0,0],[103,null,1,null],[104,4,null,null],[105,null,null,null],[106,4,0,2]]);
 const loaded=new ExcelJS.Workbook();
 await loaded.xlsx.load(await book.xlsx.writeBuffer());
 const rows=parsePhysical(loaded);
 assert.strictEqual(rows.length,6);
 const expected=[[101,4,1,3],[102,0,0,0],[103,null,1,null],[104,4,null,null],[105,null,null,null],[106,4,0,2]];
 for(let i=0;i<expected.length;i++)for(let j=0;j<4;j++)
  assert.strictEqual(rows[i][physicalHeaders[j]],expected[i][j]);
});
test('physical parser rejects missing worksheet without creating it',()=>{
 const book=new (require('exceljs').Workbook)();
 assert.throws(()=>parsePhysical(book),{code:'RECONCILIATION_MACHINE_METADATA_REQUIRED'});
 assert.strictEqual(book.worksheets.length,0);
});
for(const [name,headers] of [
 ['missing',physicalHeaders.slice(0,3)],
 ['wrong name',[...physicalHeaders.slice(0,3),'wrong']],
 ['wrong order',[physicalHeaders[1],physicalHeaders[0],...physicalHeaders.slice(2)]],
 ['extra',[...physicalHeaders,'extra']]
]){
 test('physical parser rejects '+name+' header',()=>{
  assert.throws(()=>parsePhysical(physicalParserFixture(headers)),{code:'RECONCILIATION_MACHINE_METADATA_HEADER_INVALID'});
 });
}
test('physical parser rejects duplicate event identity',()=>{
 assert.throws(()=>parsePhysical(physicalParserFixture(physicalHeaders,[[101,4,1,3],[101,4,1,3]])),{code:'RECONCILIATION_MACHINE_METADATA_DUPLICATE'});
});
test('physical parser rejects invalid event identities',()=>{
 for(const id of [null,0,-1,1.5,Number.MAX_SAFE_INTEGER+1,NaN,Infinity,'101',true,{formula:'101',result:101}]){
  assert.throws(()=>parsePhysical(physicalParserFixture(physicalHeaders,[[id,4,1,3]])),{code:'RECONCILIATION_MACHINE_METADATA_INVALID'});
 }
});
test('physical parser rejects invalid hours in each metric column',()=>{
 for(const value of [-1,NaN,Infinity,-Infinity,'0','',true,new Date('2026-12-16'),{formula:'1+1',result:2},{error:'#DIV/0!'}]){
  for(let col=1;col<=3;col++){
   const row=[101,4,1,3];row[col]=value;
   assert.throws(()=>parsePhysical(physicalParserFixture(physicalHeaders,[row])),{code:'RECONCILIATION_MACHINE_METADATA_INVALID'});
  }
 }
});
test('physical parser rejects extra data column and accepts header-only metadata',()=>{
 assert.throws(()=>parsePhysical(physicalParserFixture(physicalHeaders,[[101,4,1,3,99]])),{code:'RECONCILIATION_MACHINE_METADATA_INVALID'});
 assert.deepStrictEqual(parsePhysical(physicalParserFixture()),[]);
});

test('independent runs with identical production dimensions aggregate without duplicates',()=>{
 const f=fixture();
 for(const key of ['accountingSnapshots','monthlyAccountingSnapshots'])
  f[key].push({...f[key][0],snapshot_id:801,actual_output:150});
 f.monthlySummary[0].actual_output=250;
 Object.assign(f.excelRows[0],{report_id:10,machine_line_id:20,event_id:700});
 f.excelRows.push({...f.excelRows[0],report_id:11,machine_line_id:21,event_id:701,actual_output:150});
 assert.deepEqual(reconcileProductionSnapshot(f).findings,[]);
 f.excelRows[1].actual_output=149;
 assert.ok(reconcileProductionSnapshot(f).findings.some(x=>x.dataset==='excel_output'&&x.type==='VALUE_MISMATCH'));
});
test('shared event is not a duplicate Excel participant identity',()=>{
 const f=fixture();
 Object.assign(f.excelRows[0],{report_id:10,machine_line_id:20,event_id:700});
 for(const key of ['accountingSnapshots','monthlyAccountingSnapshots'])
  f[key].push({...f[key][0],snapshot_id:801,worker_id:502});
 f.monthlySummary.push({...f.monthlySummary[0],worker_id:502});
 f.excelRows.push({...f.excelRows[0],report_id:11,machine_line_id:21,worker_id:502});
 assert.deepEqual(reconcileProductionSnapshot(f).findings,[]);
});

test('physical reconciliation engine detects duplicate event rows independently of parser',()=>{
 const f={machineEvents:[{event_id:101,machine_time_hours:4,physical_deduction_hours:1}],excelPhysicalMachineRows:[{machine_event_id:101,machine_hours:4,machine_deduction_hours:1,machine_net_hours:3},{machine_event_id:101,machine_hours:4,machine_deduction_hours:1,machine_net_hours:3}]};
 assert.ok(reconcileProductionSnapshot(f).findings.some(x=>x.dataset==='excel_physical_machine_metrics'&&x.type==='DUPLICATE'));
});

test('physical reconciliation distinguishes missing links from duplicate expected event records',()=>{
 const f=fixture();
 Object.assign(f.excelRows[0],{report_id:10,machine_line_id:20,event_id:700});
 f.excelPhysicalMachineRows=[{machine_event_id:700,machine_hours:4,machine_deduction_hours:0,machine_net_hours:4}];
 assert.deepStrictEqual(reconcileProductionSnapshot(f).findings,[]);
 f.excelPhysicalMachineRows=[];
 assert.ok(reconcileProductionSnapshot(f).findings.some(x=>x.dataset==='excel_physical_machine_links'&&x.type==='MISSING'));
 f.excelPhysicalMachineRows=[{machine_event_id:700,machine_hours:4,machine_deduction_hours:0,machine_net_hours:4}];
 f.machineEvents.push({...f.machineEvents[0]});
 assert.ok(reconcileProductionSnapshot(f).findings.some(x=>x.dataset==='excel_physical_machine_metrics'&&x.type==='DUPLICATE'));
});


test('production exporter round-trip preserves raw report details once before machine expansion',async(t)=>{
 const fs=require('node:fs/promises');
 const os=require('node:os');
 const path=require('node:path');
 const ExcelJS=require('exceljs');
 const settings=require('../services/formulaSettingsService');
 t.after(()=>require('../config/db').closePool());
 t.mock.method(settings,'getSettingsMapsForDates',async dates=>new Map(dates.map(date=>[date,{}])));
 const {buildCommonProcessMonthlyWorkbook}=require('../services/commonProcessMonthlyExcelService');
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-reconcile-report-details-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const reports=[{id:10,worker_id:501,worker_code:'501',process_id:1,process_code:'GC',
  process_name:'Gia công',operation_mode:'MACHINE',work_date:'2026-12-16',shift:'A',
  machine_no:'5',product_name:'PX',total_time:4,actual_time:4,deduction_time:0,
  actual_output:100,tt_ok:95,tt_ng:5,standard_output:25,training_percent_snapshot:100,
  deductions:[],defects:[],
  machineLines:[{id:20,machine_event_id:101,machine_code:'5',product_code:'PX',
   machine_time_hours:4,excel_machine_time_hours:4,deduction_time_hours:0,
   standard_output:25,ok_quantity:95,ng_quantity:5,deductions_json:'[]',defects_json:'[]'}],
  eventLines:[{id:101,machine_time_hours:4,physical_deduction_hours:1}]}];
 reports[0].deductions=[{deduction_type_id:56,hours:1},{deduction_type_id:57,hours:null},{deduction_type_id:58,hours:0}];
 reports[0].defects=[{defect_type_id:77,quantity:5},{defect_type_id:78,quantity:null},{defect_type_id:79,quantity:0}];
 reports[0].machineLines.push({...reports[0].machineLines[0],id:21});
 reports.push(structuredClone(reports[0]));
 const target={folder,filePath:path.join(folder,'fixture.xlsx'),metadataPath:path.join(folder,'fixture.json'),fileName:'fixture.xlsx'};
 await buildCommonProcessMonthlyWorkbook(structuredClone(reports),'2026-12',{persistence:{getMonthlyTarget:()=>target}});
 const book=new ExcelJS.Workbook();
 await book.xlsx.load(await fs.readFile(target.filePath));
 assert.strictEqual(book.getWorksheet('_KTC_EVENT_DEFECTS_V1'),undefined);
 const metadata=book.getWorksheet('_KTC_MACHINE_EVENTS_V1');
 assert.ok(metadata);
 assert.strictEqual(metadata.actualRowCount,2);
 assert.strictEqual(metadata.rowCount,2);
 assert.deepStrictEqual(metadata.getRow(2).values.slice(1),[101,4,1,3]);
 const details=book.getWorksheet('_KTC_REPORT_DETAILS_V1');
 assert.strictEqual(details.state,'veryHidden');
 assert.deepStrictEqual(details.getRow(1).values.slice(1),['report_id','detail_kind','detail_type_id','value']);
 assert.strictEqual(details.actualRowCount,7);
 const expected=[[10,'DEDUCTION',56,1],[10,'DEDUCTION',57,null],[10,'DEDUCTION',58,0],[10,'DEFECT',77,5],[10,'DEFECT',78,null],[10,'DEFECT',79,0]];
 for(let i=0;i<expected.length;i++)for(let j=0;j<4;j++)
  assert.strictEqual(details.getRow(i+2).getCell(j+1).value,expected[i][j]);
 assert.strictEqual(book.getWorksheet('_KTC_RECONCILE_V1').actualRowCount,3);
 assertGcBusinessRow(book.getWorksheet('Cắt lồng'),3,'501',95,5);
 assertGcBusinessRow(book.getWorksheet('Cắt lồng'),4,'501',95,5);
});


test('production exporter round-trip preserves independent machine line details and shared event participants',async(t)=>{
 const fs=require('node:fs/promises');
 const os=require('node:os');
 const path=require('node:path');
 const ExcelJS=require('exceljs');
 const settings=require('../services/formulaSettingsService');
 t.after(()=>require('../config/db').closePool());
 t.mock.method(settings,'getSettingsMapsForDates',async dates=>new Map(dates.map(date=>[date,{}])));
 const {buildCommonProcessMonthlyWorkbook}=require('../services/commonProcessMonthlyExcelService');
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-reconcile-line-details-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const reports=[{id:10,worker_id:501,worker_code:'501',process_id:1,process_code:'GC',
  process_name:'Gia công',operation_mode:'MACHINE',work_date:'2026-12-16',shift:'A',
  machine_no:'5',product_name:'PX',total_time:4,actual_time:4,deduction_time:0,
  actual_output:100,tt_ok:95,tt_ng:5,standard_output:25,training_percent_snapshot:100,
  deductions:[],defects:[],
  machineLines:[{id:20,machine_event_id:101,machine_code:'5',product_code:'PX',
   machine_time_hours:4,excel_machine_time_hours:4,deduction_time_hours:0,
   standard_output:25,ok_quantity:95,ng_quantity:5,deductions_json:'[]',defects_json:'[]'}],
  eventLines:[{id:101,machine_time_hours:4,physical_deduction_hours:1}]}];
 reports[0].machineDeductions=JSON.stringify([{deduction_type_id:56,hours:1.5},{deduction_type_id:57,hours:null},{deduction_type_id:58,hours:0}]);
 reports[0].deductions=[{deduction_type_id:56,hours:2}];
 reports[0].defects=[{defect_type_id:77,quantity:5}];
 const first=reports[0].machineLines[0];
 first.deductions_json=JSON.stringify([{deduction_type_id:56,hours:0.5},{deduction_type_id:57,hours:null},{deduction_type_id:58,hours:0}]);
 first.defects_json=JSON.stringify([{defect_type_id:77,quantity:5},{defect_type_id:78,quantity:null},{defect_type_id:79,quantity:0}]);
 reports[0].machineLines.push({...first,id:21,machine_event_id:null,deductions_json:'[]',defects_json:'[]',
  deductions:[],defects:[{defect_type_id:77,quantity:2}]});
 const second=structuredClone(reports[0]);
 Object.assign(second,{id:11,worker_id:502,worker_code:'502',deductions:[],defects:[],machineDeductions:[{deduction_type_id:56,hours:0.75}]});
 second.machineLines=[{...first,id:22,deductions_json:[{deduction_type_id:56,hours:0.25}],defects_json:[{defect_type_id:77,quantity:1}]}];
 reports.push(second,structuredClone(reports[0]));
 const target={folder,filePath:path.join(folder,'fixture.xlsx'),metadataPath:path.join(folder,'fixture.json'),fileName:'fixture.xlsx'};
 const physicalExpected=[[101,77,501,3],[101,77,502,2],[101,78,null,null],[101,79,501,0]];
 const physicalEventDefects=physicalExpected.map(([machine_event_id,defect_type_id,responsible_worker_id,quantity])=>({machine_event_id,defect_type_id,responsible_worker_id,quantity}));
 await buildCommonProcessMonthlyWorkbook(structuredClone(reports),'2026-12',{physicalEventDefects,persistence:{getMonthlyTarget:()=>target}});
 const baseline=await fs.readFile(target.filePath);
 const eventCopy=async()=>{const copy=new ExcelJS.Workbook();await copy.xlsx.load(baseline);return copy;};
 // Keep mutation workbooks out of scope before the reconciliation adapter loads its own copy.
 const mutatedBuffer=async(sheetName,mutate)=>{
  const copy=await eventCopy();
  mutate(copy.getWorksheet(sheetName));
  return await copy.xlsx.writeBuffer();
 };
 const physicalName='_KTC_EVENT_DEFECTS_V1';
 const contractHeaders=[['report_id','detail_kind','detail_type_id','value'],['report_id','machine_line_id','machine_event_id','detail_kind','detail_type_id','value'],['report_id','deduction_type_id','hours']];
 const contractNames=['_KTC_REPORT_DETAILS_V1','_KTC_MACHINE_LINE_DETAILS_V1','_KTC_LEGACY_MACHINE_DEDUCT_V1'];
 let expected,legacyExpected;
 // Release the baseline workbook and all worksheet references before adapter round-trips.
 {
 const book=new ExcelJS.Workbook();
 await book.xlsx.load(baseline);
 const metadata=book.getWorksheet('_KTC_MACHINE_EVENTS_V1');
 assert.ok(metadata);
 assert.strictEqual(metadata.actualRowCount,2);
 assert.strictEqual(metadata.rowCount,2);
 assert.deepStrictEqual(metadata.getRow(2).values.slice(1),[101,4,1,3]);
 const physical=book.getWorksheet('_KTC_EVENT_DEFECTS_V1');
 assert.strictEqual(physical.state,'veryHidden');
 assert.deepStrictEqual(physical.getRow(1).values.slice(1),['machine_event_id','defect_type_id','responsible_worker_id','quantity']);
 assert.strictEqual(physical.actualRowCount,physicalExpected.length+1);
 for(let i=0;i<physicalExpected.length;i++)for(let j=0;j<4;j++)
  assert.strictEqual(physical.getRow(i+2).getCell(j+1).value,physicalExpected[i][j]);
 const {parsePhysicalEventDefects}=require('../services/productionReconciliationAdapters');
 assert.deepStrictEqual(parsePhysicalEventDefects(book),physicalEventDefects);
 for(const [col,value,code] of [[1,0,'INVALID'],[1,999,'LINK_INVALID'],[2,null,'INVALID'],[3,-1,'INVALID'],[4,-1,'INVALID'],[4,'0','INVALID'],[4,{formula:'1+1',result:2},'INVALID']]){
  const cell=physical.getRow(2).getCell(col),old=cell.value;
  cell.value=value;
  try{assert.throws(()=>parsePhysicalEventDefects(book),{code:'RECONCILIATION_EVENT_DEFECT_'+code});}finally{cell.value=old;}
 }
 {
 const eventDuplicate=await eventCopy();
 eventDuplicate.getWorksheet(physical.name).addRow(physicalExpected[0]);
 assert.deepStrictEqual(parsePhysicalEventDefects(eventDuplicate),[...physicalEventDefects,physicalEventDefects[0]]);
 }
 {
 const eventEmpty=await eventCopy();
 eventEmpty.removeWorksheet(eventEmpty.getWorksheet(physical.name).id);
 const headerOnly=eventEmpty.addWorksheet(physical.name);
 headerOnly.state='veryHidden';
 headerOnly.addRow(physical.getRow(1).values.slice(1));
 await eventEmpty.xlsx.load(await eventEmpty.xlsx.writeBuffer());
 assert.deepStrictEqual(parsePhysicalEventDefects(eventEmpty),[]);
 eventEmpty.removeWorksheet(eventEmpty.getWorksheet(physical.name).id);
 assert.throws(()=>parsePhysicalEventDefects(eventEmpty),{code:'RECONCILIATION_EVENT_DEFECT_REQUIRED'});
 }
 {
 const eventHeader=await eventCopy();eventHeader.getWorksheet(physical.name).getRow(1).getCell(1).value='wrong';
 assert.throws(()=>parsePhysicalEventDefects(eventHeader),{code:'RECONCILIATION_EVENT_DEFECT_HEADER_INVALID'});
 }
 const details=book.getWorksheet('_KTC_MACHINE_LINE_DETAILS_V1');
 assert.strictEqual(details.state,'veryHidden');
 assert.deepStrictEqual(details.getRow(1).values.slice(1),['report_id','machine_line_id','machine_event_id','detail_kind','detail_type_id','value']);
 expected=[[10,20,101,'DEDUCTION',56,0.5],[10,20,101,'DEDUCTION',57,null],[10,20,101,'DEDUCTION',58,0],
  [10,20,101,'DEFECT',77,5],[10,20,101,'DEFECT',78,null],[10,20,101,'DEFECT',79,0],
  [10,21,null,'DEFECT',77,2],[11,22,101,'DEDUCTION',56,0.25],[11,22,101,'DEFECT',77,1]];
 assert.strictEqual(details.actualRowCount,expected.length+1);
 for(let i=0;i<expected.length;i++)for(let j=0;j<6;j++)
  assert.strictEqual(details.getRow(i+2).getCell(j+1).value,expected[i][j]);
 const legacy=book.getWorksheet('_KTC_LEGACY_MACHINE_DEDUCT_V1');
 assert.strictEqual(legacy.state,'veryHidden');
 assert.deepStrictEqual(legacy.getRow(1).values.slice(1),['report_id','deduction_type_id','hours']);
 legacyExpected=[[10,56,1.5],[10,57,null],[10,58,0],[11,56,0.75]];
 assert.strictEqual(legacy.actualRowCount,legacyExpected.length+1);
 for(let i=0;i<legacyExpected.length;i++)for(let j=0;j<3;j++)
  assert.strictEqual(legacy.getRow(i+2).getCell(j+1).value,legacyExpected[i][j]);
 const parent=book.getWorksheet('_KTC_REPORT_DETAILS_V1');
 assert.strictEqual(parent.actualRowCount,3);
 assert.deepStrictEqual(parent.getRow(2).values.slice(1),[10,'DEDUCTION',56,2]);
 assert.strictEqual(book.getWorksheet('_KTC_RECONCILE_V1').actualRowCount,4);
 for(const [n,worker] of [[3,'501'],[4,'501'],[5,'502']])assertGcBusinessRow(book.getWorksheet('Cắt lồng'),n,worker,95,5);
 const {parseReportDetails,parseMachineLineDetails,parseLegacyMachineDeductions}=require('../services/productionReconciliationAdapters');
 const contracts=[
  [parent,parseReportDetails,['report_id','detail_kind','detail_type_id','value']],
  [details,parseMachineLineDetails,['report_id','machine_line_id','machine_event_id','detail_kind','detail_type_id','value']],
  [legacy,parseLegacyMachineDeductions,['report_id','deduction_type_id','hours']]
 ];
 assert.deepStrictEqual(parseMachineLineDetails(book),expected.map(values=>Object.fromEntries(contracts[1][2].map((h,i)=>[h,values[i]]))));
 assert.deepStrictEqual(parseLegacyMachineDeductions(book),legacyExpected.map(values=>Object.fromEntries(contracts[2][2].map((h,i)=>[h,values[i]]))));
 assert.deepStrictEqual(parseReportDetails(book),[{report_id:10,detail_kind:'DEDUCTION',detail_type_id:56,value:2},{report_id:10,detail_kind:'DEFECT',detail_type_id:77,value:5}]);
 for(const [sheet,parse,headers] of contracts){
  const original=parse(book);
  const row=sheet.getRow(2);
  const change=(col,value,code)=>{
   const cell=row.getCell(col),old=cell.value;cell.value=value;
   try{assert.throws(()=>parse(book),{code:'RECONCILIATION_DETAIL_'+code});}finally{cell.value=old;}
  };
  for(const bad of [null,0,-1,1.5,'bad',true])change(1,bad,'INVALID');
  change(1,999,'LINK_INVALID');
  const typeCol=headers.indexOf('detail_type_id')+1||headers.indexOf('deduction_type_id')+1;
  for(const bad of [null,0,-1,'bad',true])change(typeCol,bad,'INVALID');
  for(const bad of [-1,'0',true,NaN,Infinity,{formula:'1+1',result:2}])change(headers.length,bad,'INVALID');
  if(headers.includes('detail_kind'))change(headers.indexOf('detail_kind')+1,'UNKNOWN','INVALID');
  const metric=row.getCell(headers.length),old=metric.value;
  metric.value=null;assert.strictEqual(parse(book)[0][headers.at(-1)],null);
  metric.value=0;assert.strictEqual(parse(book)[0][headers.at(-1)],0);metric.value=old;
  {
  const headerBook=await eventCopy();
  const headerSheet=headerBook.getWorksheet(sheet.name);
  const h=headerSheet.getRow(1).getCell(1);h.value='wrong';
  assert.throws(()=>parse(headerBook),{code:'RECONCILIATION_DETAIL_HEADER_INVALID'});h.value=headers[0];
  const extra=headerSheet.getRow(1).getCell(headers.length+1);extra.value='extra';
  assert.throws(()=>parse(headerBook),{code:'RECONCILIATION_DETAIL_HEADER_INVALID'});extra.value=null;
  // Round-trip removes the deliberately created empty trailing cell.
  }
  const clean=await eventCopy();
  const cleanSheet=clean.getWorksheet(sheet.name);
  cleanSheet.addRow(headers.map(h=>original[0][h]));
  assert.deepStrictEqual(parse(clean),[...original,original[0]]);
  clean.removeWorksheet(cleanSheet.id);
  assert.throws(()=>parse(clean),{code:'RECONCILIATION_DETAIL_REQUIRED'});
 }
 const line=details.getRow(2);
 for(const [col,bad,code] of [[2,null,'INVALID'],[2,22,'LINK_INVALID'],[3,null,'LINK_INVALID'],[3,999,'LINK_INVALID'],[3,0,'INVALID']]){
  const cell=line.getCell(col),old=cell.value;cell.value=bad;
  assert.throws(()=>parseMachineLineDetails(book),{code:'RECONCILIATION_DETAIL_'+code});cell.value=old;
 }

 }
 // Expected detail rows are independent fixture facts, never parsed from Excel.
 const {reconcileWorkbook}=require('../services/productionReconciliationAdapters');
 const monthlySummary=[{worker_id:501,actual_output:200},{worker_id:502,actual_output:100}].map(r=>({...r,work_date:'2026-12-16',shift:'A',process_id:1,machine_code:'5',product_code:'PX'}));
 const machineEvents=[{event_id:101,machine_time_hours:4,physical_deduction_hours:1,physical_ng_quantity:null}];
 const snapshot={monthlySummary,machineEvents,linkedMachineEvents:structuredClone(machineEvents),
  expectedPhysicalEventDefects:structuredClone(physicalEventDefects),
  accountingSnapshots:monthlySummary.map((r,i)=>({...r,snapshot_id:800+i})),
  expectedReportDetails:[{report_id:10,detail_kind:'DEDUCTION',detail_type_id:56,value:2},{report_id:10,detail_kind:'DEFECT',detail_type_id:77,value:5}],
  expectedMachineLineDetails:expected.map(values=>Object.fromEntries(contractHeaders[1].map((h,i)=>[h,values[i]]))),
  expectedLegacyMachineDeductions:legacyExpected.map(values=>Object.fromEntries(contractHeaders[2].map((h,i)=>[h,values[i]])))};
 snapshot.monthlyAccountingSnapshots=structuredClone(snapshot.accountingSnapshots);
 const reconcile=(buffer=baseline,source=snapshot)=>reconcileWorkbook({reports,snapshot:source,buffer});
 assert.deepStrictEqual((await reconcile()).findings,[]);
 const physicalDataset='excel_physical_event_defects';
 for(const [type,mutate] of [
  ['VALUE_MISMATCH',ws=>{ws.getRow(2).getCell(4).value=4;}],
  ['NULL_MISMATCH',ws=>{ws.getRow(4).getCell(4).value=0;}],
  ['MISSING',ws=>ws.spliceRows(2,1)],
  ['DUPLICATE',ws=>ws.addRow(physicalExpected[0])],
  ['UNEXPECTED',ws=>ws.addRow([101,999,null,0])]
 ]){
  assert.ok((await reconcile(await mutatedBuffer(physicalName,mutate))).findings.some(f=>f.dataset===physicalDataset&&f.type===type),type);
 }
 const missingExpected=structuredClone(snapshot);delete missingExpected.expectedPhysicalEventDefects;
 await assert.rejects(reconcile(baseline,missingExpected),{code:'RECONCILIATION_EVENT_DEFECT_SNAPSHOT_REQUIRED'});
 const emptyExpected=structuredClone(snapshot);emptyExpected.expectedPhysicalEventDefects=[];
 assert.ok((await reconcile(baseline,emptyExpected)).findings.some(f=>f.dataset===physicalDataset&&f.type==='UNEXPECTED'));
 const legacyBuffer=await (async()=>{
  const legacyBook=await eventCopy();legacyBook.removeWorksheet(legacyBook.getWorksheet(physicalName).id);
  return legacyBook.xlsx.writeBuffer();
 })();
 await assert.rejects(reconcile(legacyBuffer),{code:'RECONCILIATION_EVENT_DEFECT_REQUIRED'});
 assert.deepStrictEqual((await reconcile(legacyBuffer,missingExpected)).findings,[]);
 // Mutate visible cells only; all hidden metadata remains unchanged.
 for(const [row,col,value,dataset,type] of [
  [3,12,99,'excel_visible_details','VALUE_MISMATCH'],
  [3,36,99,'excel_visible_details','VALUE_MISMATCH'],
  [3,12,null,'excel_visible_details','NULL_MISMATCH'],
  [3,26,7,'excel_visible_details','NULL_MISMATCH'],
  [2,12,'changed header','excel_visible_headers','VALUE_MISMATCH']
 ]){
  const result=await reconcile(await mutatedBuffer('Cắt lồng',ws=>{ws.getRow(row).getCell(col).value=value;}));
  assert.strictEqual(result.success,false);
  assert.ok(result.findings.some(f=>f.dataset===dataset&&f.type===type&&f.identity.column===String(col)),dataset+' '+col);
  assert.ok(!result.findings.some(f=>['excel_report_details','excel_machine_line_details','excel_legacy_machine_deductions'].includes(f.dataset)));
 }
 const datasets=['excel_report_details','excel_machine_line_details','excel_legacy_machine_deductions'];
 const expectedKeys=['expectedReportDetails','expectedMachineLineDetails','expectedLegacyMachineDeductions'];
 for(let i=0;i<contractNames.length;i++){
  const headers=contractHeaders[i],dataset=datasets[i],key=expectedKeys[i];
  const verify=async(type,mutate)=>{
   const result=await reconcile(await mutatedBuffer(contractNames[i],mutate));
   assert.strictEqual(result.success,false);
   assert.ok(result.findings.some(f=>f.dataset===dataset&&f.type===type),dataset+' '+type);
  };
  await verify('VALUE_MISMATCH',ws=>{ws.getRow(2).getCell(headers.length).value=99;});
  await verify('NULL_MISMATCH',ws=>{ws.getRow(2).getCell(headers.length).value=null;});
  await verify('MISSING',ws=>ws.spliceRows(2,1));
  await verify('DUPLICATE',ws=>ws.addRow(headers.map(h=>snapshot[key][0][h])));
  await verify('UNEXPECTED',ws=>{const values=headers.map(h=>snapshot[key][0][h]);values[headers.length-2]=999;ws.addRow(values);});
  const duplicate=structuredClone(snapshot);duplicate[key].push(structuredClone(duplicate[key][0]));
  assert.ok((await reconcile(baseline,duplicate)).findings.some(f=>f.dataset===dataset&&f.type==='DUPLICATE'));
  const missing=structuredClone(snapshot);delete missing[key];
  await assert.rejects(reconcile(baseline,missing),{code:'RECONCILIATION_DETAIL_SNAPSHOT_REQUIRED'});
  const empty=structuredClone(snapshot);empty[key]=[];
  assert.ok((await reconcile(baseline,empty)).findings.some(f=>f.dataset===dataset&&f.type==='UNEXPECTED'));
 }

});

test('monthly physical event reader batches shared and independent events without losing source rows',async()=>{
 const {loadPhysicalEventDefects}=require('../services/monthlyExcelService').__test;
 const rows=[{machine_event_id:101,defect_type_id:77,responsible_worker_id:501,quantity:3},
  {machine_event_id:101,defect_type_id:77,responsible_worker_id:502,quantity:0}];
 rows.push({...rows[0]});
 let calls=0;
 const read=async(sql,ids)=>{calls++;assert.match(sql,/FROM machine_production_event_defects/);assert.deepStrictEqual(ids,[101,102]);return rows;};
 assert.deepStrictEqual(await loadPhysicalEventDefects([101,101,102],read),rows);
 assert.strictEqual(calls,1);
 assert.deepStrictEqual(await loadPhysicalEventDefects([],()=>{throw Error('unexpected query');}),[]);
 assert.deepStrictEqual(await loadPhysicalEventDefects([102],async()=>[]),[]);
 await assert.rejects(loadPhysicalEventDefects([101],async()=>{throw Error('reader failed');}),/reader failed/);
 await assert.rejects(loadPhysicalEventDefects([101],async()=>undefined),/invalid rows/);
});

 test('physical event NG is independent of participant count and preserves unknown totals',()=>{
 const f=fixture();
 Object.assign(f.excelRows[0],{report_id:10,machine_line_id:20,event_id:700});
 for(const key of ['accountingSnapshots','monthlyAccountingSnapshots'])
  f[key].push({...f[key][0],snapshot_id:801,worker_id:502});
 f.monthlySummary.push({...f.monthlySummary[0],worker_id:502});
 f.excelRows.push({...f.excelRows[0],report_id:11,machine_line_id:21,worker_id:502});
 f.expectedPhysicalEventDefects=[{machine_event_id:700,defect_type_id:77,responsible_worker_id:501,quantity:3},
  {machine_event_id:700,defect_type_id:77,responsible_worker_id:502,quantity:2},
  {machine_event_id:700,defect_type_id:78,responsible_worker_id:null,quantity:0}];
 f.excelPhysicalEventDefects=structuredClone(f.expectedPhysicalEventDefects);
 assert.deepStrictEqual(reconcileProductionSnapshot(f).findings,[]);
 f.excelPhysicalEventDefects.push({...f.excelPhysicalEventDefects[0]});
 assert.ok(reconcileProductionSnapshot(f).findings.some(x=>x.dataset==='excel_physical_event_ng'&&x.actual===8&&x.expected===5));
 f.excelPhysicalEventDefects=structuredClone(f.expectedPhysicalEventDefects);
 f.excelPhysicalEventDefects[2].quantity=null;
 assert.ok(reconcileProductionSnapshot(f).findings.some(x=>x.dataset==='excel_physical_event_ng'&&x.type==='NULL_MISMATCH'));
 f.expectedPhysicalEventDefects=[];f.excelPhysicalEventDefects=[];
 assert.ok(reconcileProductionSnapshot(f).findings.some(x=>x.dataset==='excel_physical_event_ng'&&x.actual===0));
 for(const key of ['machineEvents','linkedMachineEvents'])f[key][0].physical_ng_quantity=0;
 assert.deepStrictEqual(reconcileProductionSnapshot(f).findings,[]);
 delete f.expectedPhysicalEventDefects;
 assert.throws(()=>reconcileProductionSnapshot(f),{code:'RECONCILIATION_EVENT_DEFECT_SNAPSHOT_REQUIRED'});
});

 test('production mode cannot silently omit expected and observed datasets',()=>{
 const {PRODUCTION_SOURCE_DATASETS,PRODUCTION_EXCEL_DATASETS}=require('../services/productionReconciliationService');
 const f=Object.fromEntries([...PRODUCTION_SOURCE_DATASETS,...PRODUCTION_EXCEL_DATASETS].map(k=>[k,[]]));
 f.mode='production';
 assert.equal(reconcileProductionSnapshot(f).success,true);
 for(const key of [...PRODUCTION_SOURCE_DATASETS,...PRODUCTION_EXCEL_DATASETS]){
  const missing={...f};delete missing[key];
  assert.throws(()=>reconcileProductionSnapshot(missing),{code:'RECONCILIATION_PRODUCTION_SNAPSHOT_REQUIRED',dataset:key});
 }
 const missing={...f};delete missing.expectedPhysicalEventDefects;delete missing.excelPhysicalEventDefects;
 assert.throws(()=>reconcileProductionSnapshot(missing),{code:'RECONCILIATION_PRODUCTION_SNAPSHOT_REQUIRED'});
});
test('production physical NG detects missing, out-of-scope and incomplete event facts',()=>{
 const {PRODUCTION_SOURCE_DATASETS,PRODUCTION_EXCEL_DATASETS}=require('../services/productionReconciliationService');
 const f=Object.fromEntries([...PRODUCTION_SOURCE_DATASETS,...PRODUCTION_EXCEL_DATASETS].map(k=>[k,[]]));
 f.mode='production';
 f.machineLines=[{report_id:10,machine_line_id:20,machine_event_id:700}];
 f.approvedMachineLines=structuredClone(f.machineLines);
 f.machineEvents=[{event_id:701}];f.linkedMachineEvents=structuredClone(f.machineEvents);
 f.excelPhysicalEventDefects=[{machine_event_id:702,defect_type_id:77,responsible_worker_id:501,quantity:0}];
 f.expectedPhysicalEventDefects=structuredClone(f.excelPhysicalEventDefects);
 const findings=reconcileProductionSnapshot(f).findings.filter(x=>x.dataset==='excel_physical_event_ng');
 assert.ok(findings.some(x=>x.type==='MISSING'&&x.identity.machine_event_id==='700'));
 assert.ok(findings.some(x=>x.type==='UNEXPECTED'&&x.identity.machine_event_id==='701'));
 assert.ok(findings.some(x=>x.type==='UNEXPECTED'&&x.identity.machine_event_id==='702'));
 assert.ok(findings.some(x=>x.type==='MISSING'&&x.field==='physical_ng_quantity'));
});

 test('canonical reader preserves raw null and zero and rejects malformed detail JSON',()=>{
 const {captureCanonicalDetails,strictDetailArray}=require('../services/monthlyExcelService').__test;
 const raw=[{id:10}];
 const deductions=[{report_id:10,hours:null},{report_id:10,hours:0}];
 const defects=[{report_id:10,quantity:null},{report_id:10,quantity:0}];
 const lines=[{id:20,deductions_json:'[{"hours":null},{"hours":0}]',defects_json:null}];
 const events=[{id:101,physical_ng_quantity:0}];
 const lineDefects=[{machine_line_id:20,quantity:0}];
 const source=captureCanonicalDetails(raw,deductions,defects,lines,events,[],lineDefects);
 assert.deepStrictEqual(source.deductions,deductions);
 assert.deepStrictEqual(source.defects,defects);
 assert.deepStrictEqual(source.machineLines[0].deductions_json,[{hours:null},{hours:0}]);
 assert.strictEqual(source.machineLines[0].defects_json,null);
 assert.deepStrictEqual(source.machineLineDefects,lineDefects);
 assert.deepStrictEqual(source.machineEvents,events);
 raw[0].id=99;assert.equal(source.reports[0].id,10);
 for(const value of ['{','{}','null',undefined,42])assert.throws(()=>strictDetailArray(value,'test'),{code:'RECONCILIATION_SOURCE_JSON_INVALID'});
 assert.deepStrictEqual(strictDetailArray('[]','test'),[]);
});
test('production schema rejects unresolved physical defect identity and null mandatory quantity',()=>{
 const {PRODUCTION_SOURCE_DATASETS,PRODUCTION_EXCEL_DATASETS}=require('../services/productionReconciliationService');
 const f=Object.fromEntries([...PRODUCTION_SOURCE_DATASETS,...PRODUCTION_EXCEL_DATASETS].map(k=>[k,[]]));
 f.mode='production';
 for(const patch of [{defect_type_id:null},{responsible_worker_id:null},{quantity:null}]){
  f.expectedPhysicalEventDefects=[{machine_event_id:101,defect_type_id:77,responsible_worker_id:501,quantity:0,...patch}];
  f.excelPhysicalEventDefects=structuredClone(f.expectedPhysicalEventDefects);
  assert.ok(reconcileProductionSnapshot(f).findings.some(x=>x.field==='production_schema'));
 }
});

test('canonical report extra JSON is validated before legacy accounting',()=>{
 const {strictReportExtra}=require('../services/monthlyExcelService').__test;
 assert.deepStrictEqual(strictReportExtra('{"gc_group_request_id":"001","hours":0}'),{gc_group_request_id:'001',hours:0});
 assert.equal(strictReportExtra(null),null);
 for(const value of ['{','[]','null','1'])assert.throws(()=>strictReportExtra(value),{code:'RECONCILIATION_SOURCE_JSON_INVALID'});
});

test('canonical source projection preserves identities and null/zero without fabricating independent datasets',()=>{
 const {buildCanonicalSourceSnapshot}=require('../services/monthlyExcelService');
 const raw={reports:[{id:10,total_time:null,deduction_time:0}],machineLines:[{id:20,report_id:10,machine_event_id:700,deductions_json:[{deduction_type_id:56,hours:null}],defects_json:[]}],
 deductions:[{report_id:10,deduction_type_id:56,hours:0}],defects:[],machineEvents:[{id:700,physical_ng_quantity:0}],physicalEventDefects:[],machineLineDefects:[{machine_line_id:20,defect_type_id:77,quantity:0}]};
 const snapshot=buildCanonicalSourceSnapshot(raw);
 assert.equal(snapshot.reports[0].report_id,10);
 assert.equal(snapshot.reports[0].worker_hours,null);
 assert.equal(snapshot.reports[0].worker_deduction_hours,0);
 assert.equal(snapshot.machineEvents[0].event_id,700);
 assert.deepStrictEqual(snapshot.expectedMachineLineDetails.map(r=>r.value),[null,0]);
 assert.equal(snapshot.expectedMachineLineDetails[1].machine_event_id,700);
 assert.equal(Object.hasOwn(snapshot,'approvedReports'),false);
 assert.throws(()=>reconcileProductionSnapshot(snapshot),{code:'RECONCILIATION_PRODUCTION_SNAPSHOT_REQUIRED'});
 assert.throws(()=>buildCanonicalSourceSnapshot({...raw,physicalEventDefects:undefined}),{code:'RECONCILIATION_PRODUCTION_SNAPSHOT_REQUIRED'});
 assert.throws(()=>buildCanonicalSourceSnapshot({...raw,machineLineDefects:[{machine_line_id:999,quantity:0}]}),{code:'RECONCILIATION_SOURCE_LINK_INVALID'});
 raw.machineLines[0].deductions_json[0].hours=4;
 assert.equal(snapshot.expectedMachineLineDetails[0].value,null);
});
