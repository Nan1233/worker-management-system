'use strict';
const ExcelJS = require('exceljs');
const {dateKey,prepareCommonProcessExcelReports}=require('./commonProcessExcelReportPreparation');
const {TEMPLATE_SHEETS,groupReportsByProcessSheet,getProcessDetailTypes}=require('./commonProcessExcelGrouping');
const {reconcileProductionSnapshot,requireProductionDatasets}=require('./productionReconciliationService');

// Read only the actual workbook worksheet; never synthesize missing metadata.
function readPhysicalMachineMetadata(workbook) {
 const metadata=workbook.getWorksheet('_KTC_MACHINE_EVENTS_V1');
 if(!metadata) {
  const code='RECONCILIATION_MACHINE_METADATA_REQUIRED';
  throw Object.assign(new Error(code),{code});
 }
 return metadata;
}

function parsePhysicalMachineMetadata(workbook) {
 const metadata=readPhysicalMachineMetadata(workbook);
 const fail=code=>{throw Object.assign(new Error(code),{code});};
 const headers=['machine_event_id','machine_hours','machine_deduction_hours','machine_net_hours'];
 const header=metadata.getRow(1);
 if(header.cellCount!==headers.length||headers.some((name,i)=>header.getCell(i+1).value!==name))
  fail('RECONCILIATION_MACHINE_METADATA_HEADER_INVALID');
 const rows=[],seen=new Set();
 const validHours=value=>value===null||(typeof value==='number'&&Number.isFinite(value)&&value>=0);
 metadata.eachRow((row,n)=>{
  if(n===1)return;
  const [machine_event_id,machine_hours,machine_deduction_hours,machine_net_hours]=headers.map((_,i)=>row.getCell(i+1).value);
  if(row.cellCount>headers.length||!Number.isSafeInteger(machine_event_id)||machine_event_id<=0||
    ![machine_hours,machine_deduction_hours,machine_net_hours].every(validHours))
   fail('RECONCILIATION_MACHINE_METADATA_INVALID');
  if(seen.has(machine_event_id)) fail('RECONCILIATION_MACHINE_METADATA_DUPLICATE');
  seen.add(machine_event_id);
  rows.push({machine_event_id,machine_hours,machine_deduction_hours,machine_net_hours});
 });
 return rows;
}

// Validate observed workbook data only; preserve duplicates for reconciliation.
const detailContracts={
 report:{sheet:'_KTC_REPORT_DETAILS_V1',headers:['report_id','detail_kind','detail_type_id','value']},
 line:{sheet:'_KTC_MACHINE_LINE_DETAILS_V1',headers:['report_id','machine_line_id','machine_event_id','detail_kind','detail_type_id','value']},
 legacy:{sheet:'_KTC_LEGACY_MACHINE_DEDUCT_V1',headers:['report_id','deduction_type_id','hours']}
};
const detailId=value=>typeof value==='number'?Number.isSafeInteger(value)&&value>0:
 typeof value==='string'&&/^[1-9][0-9]*$/.test(value);
const detailKey=(report,line,event)=>JSON.stringify([String(report),String(line),event===null?null:String(event)]);
function parseDetailedMetadata(book,kind,observedRows){
 const {sheet,headers}=detailContracts[kind];
 const fail=suffix=>{const code='RECONCILIATION_DETAIL_'+suffix;throw Object.assign(new Error(code+': '+sheet),{code});};
 const metadata=book.getWorksheet(sheet);
 if(!metadata)fail('REQUIRED');
 const header=metadata.getRow(1);
 if(header.cellCount!==headers.length||headers.some((h,i)=>header.getCell(i+1).value!==h))fail('HEADER_INVALID');
 const identities=observedRows??readWorkbookRows(book,[]);
 const reports=new Set(identities.map(r=>String(r.report_id)));
 const links=new Set(identities.filter(r=>r.machine_line_id!==null).map(r=>detailKey(r.report_id,r.machine_line_id,r.event_id)));
 const rows=[];
 metadata.eachRow((row,n)=>{
  if(n===1)return;
  const r=Object.fromEntries(headers.map((h,i)=>[h,row.getCell(i+1).value]));
  const metric=kind==='legacy'?r.hours:r.value;
  if(row.cellCount>headers.length||!detailId(r.report_id)||
    !detailId(kind==='legacy'?r.deduction_type_id:r.detail_type_id)||
    (kind!=='legacy'&&!['DEDUCTION','DEFECT'].includes(r.detail_kind))||
    (kind==='line'&&(!detailId(r.machine_line_id)||(r.machine_event_id!==null&&!detailId(r.machine_event_id))))||
    !(metric===null||(typeof metric==='number'&&Number.isFinite(metric)&&metric>=0)))fail('INVALID');
  if(!reports.has(String(r.report_id))||
    (kind==='line'&&!links.has(detailKey(r.report_id,r.machine_line_id,r.machine_event_id))))fail('LINK_INVALID');
  rows.push(r);
 });
 return rows;
}
function parseReportDetails(book,observedRows){return parseDetailedMetadata(book,'report',observedRows);}
function parseMachineLineDetails(book,observedRows){return parseDetailedMetadata(book,'line',observedRows);}
function parseLegacyMachineDeductions(book,observedRows){return parseDetailedMetadata(book,'legacy',observedRows);}

// Physical event details are independent of worker participation details.
function parsePhysicalEventDefects(book, observedRows, physicalRows) {
 const sheet='_KTC_EVENT_DEFECTS_V1';
 const fail=suffix=>{const code='RECONCILIATION_EVENT_DEFECT_'+suffix;throw Object.assign(new Error(code+': '+sheet),{code});};
 const metadata=book.getWorksheet(sheet);
 if(!metadata)fail('REQUIRED');
 const headers=['machine_event_id','defect_type_id','responsible_worker_id','quantity'];
 const header=metadata.getRow(1);
 if(header.cellCount!==headers.length||headers.some((h,i)=>header.getCell(i+1).value!==h))fail('HEADER_INVALID');
 const linked=new Set((observedRows??readWorkbookRows(book,[])).filter(r=>r.event_id!==null).map(r=>String(r.event_id)));
 const events=new Set((physicalRows??parsePhysicalMachineMetadata(book)).map(r=>String(r.machine_event_id)));
 const rows=[];
 metadata.eachRow((row,n)=>{
  if(n===1)return;
  const r=Object.fromEntries(headers.map((h,i)=>[h,row.getCell(i+1).value]));
  // Preserve unknown raw values pending verification of the deployed schema.
  if(row.cellCount>headers.length||!detailId(r.machine_event_id)||!detailId(r.defect_type_id)||
    !(r.responsible_worker_id===null||detailId(r.responsible_worker_id))||
    !(r.quantity===null||(typeof r.quantity==='number'&&Number.isSafeInteger(r.quantity)&&r.quantity>=0)))fail('INVALID');
  if(!linked.has(String(r.machine_event_id))||!events.has(String(r.machine_event_id)))fail('LINK_INVALID');
  rows.push(r);
 });
 return rows;
}

const {buildCommonProcessExcelRowValues}=require('./commonProcessExcelRowValues');
const {MAX_DEDUCTIONS,MAX_DEFECTS,PRODUCT_COLUMN,NG_RATE_COLUMN}=require('./commonProcessExcelColumns');
const detailColumns=[
 ...Array.from({length:MAX_DEDUCTIONS},(_,i)=>({column:PRODUCT_COLUMN-MAX_DEDUCTIONS+i,kind:'DEDUCTION',index:i})),
 ...Array.from({length:MAX_DEFECTS},(_,i)=>({column:NG_RATE_COLUMN+1+i,kind:'DEFECT',index:i}))
];
function expectedVisibleDetails(reports){
 const rows=[];
 for(const [sheet,items] of groupReportsByProcessSheet(prepareCommonProcessExcelReports(structuredClone(reports)))){
  const {processDeductions,processDefects}=getProcessDetailTypes(items);
  for(const report of items){
   const values=buildCommonProcessExcelRowValues(report,processDeductions,processDefects,0,report.calculationSettings||{});
   for(const {column,kind,index} of detailColumns){
    const type=(kind==='DEDUCTION'?processDeductions:processDefects)[index];
    rows.push({sheet,report_id:report.id,machine_line_id:report._gcMachineLineId??null,event_id:report._gcMachineEventId??null,
     column,header:type?.name||'',value:values[column-1]??null});
   }
  }
 }
 return rows;
}
function readVisibleDetails(book,excelRows){
 const rows=[],headers=new Map();
 for(const r of excelRows){
  const sheet=book.getWorksheet(r.sheet);
  let headerRow=r.excel_row-1;
  while(headerRow>0&&typeof sheet.getRow(headerRow).getCell(1).value==='number')headerRow--;
  const key=JSON.stringify([r.sheet,headerRow]);
  if(!headers.has(key))headers.set(key,detailColumns.map(({column})=>sheet.getRow(headerRow).getCell(column).value));
  for(const [i,{column}] of detailColumns.entries()){
   const raw=sheet.getRow(r.excel_row).getCell(column).value;
   const header=headers.get(key)[i];
   if(raw!==null&&(typeof raw!=='number'||!Number.isFinite(raw))){
    const code='RECONCILIATION_VISIBLE_DETAIL_INVALID';
    throw Object.assign(new Error(code+': '+r.sheet+' row '+r.excel_row+' column '+column),{code});
   }
   if(header!==null&&typeof header!=='string'){
    const code='RECONCILIATION_VISIBLE_HEADER_INVALID';throw Object.assign(new Error(code),{code});
   }
   rows.push({sheet:r.sheet,report_id:r.report_id,machine_line_id:r.machine_line_id,event_id:r.event_id,column,header:header??'',value:raw});
  }
 }
 return rows;
}

function snapshotRows(reports) {
 if(!Array.isArray(reports)) throw new TypeError('Approved reports required');
 const prepared=prepareCommonProcessExcelReports(structuredClone(reports));
 const rows=[];
 for(const [sheet,items] of groupReportsByProcessSheet(prepared)) {
  for(const r of items) {
   if(r.id==null||r.worker_id==null||r.process_id==null||!r.worker_code) throw new Error('RECONCILIATION_IDENTITY_REQUIRED');
   rows.push({sheet,report_id:r.id,machine_line_id:r._gcMachineLineId??null,event_id:r._gcMachineEventId??null,
    work_date:dateKey(r.work_date),shift:r.shift,process_id:r.process_id,worker_id:r.worker_id,worker_code:String(r.worker_code),
    machine_code:r.machine_no??'',product_code:r.product_name??'',actual_output:r.actual_output??null,
    tt_ok:r.tt_ok??null,tt_ng:r.tt_ng??null,worker_hours:r.excelExportTimes.totalHours,
    worker_deduction_hours:r.excelExportTimes.deductionHours,machine_hours:r._gcAggregatePhysicalHours??null});
  }
 }
 return rows;
}
async function workbookRows(buffer,expected) {
 const book=new ExcelJS.Workbook(); await book.xlsx.load(buffer);
 return readWorkbookRows(book,expected);
}
function readWorkbookRows(book,expected) {
 const metadata=book.getWorksheet('_KTC_RECONCILE_V1');
 const fail=(code)=>{throw Object.assign(new Error(code),{code});};
 if(!metadata) fail('RECONCILIATION_METADATA_REQUIRED');
 const headers=['sheet','excel_row','report_id','worker_id','process_id','machine_line_id','machine_event_id'];
 if(headers.some((name,i)=>metadata.getRow(1).getCell(i+1).value!==name)) fail('RECONCILIATION_METADATA_INVALID');
 const identities=new Map(),used=new Set();
 const validId=value=>typeof value==='number'?Number.isSafeInteger(value)&&value>0:typeof value==='string'&&/^[1-9][0-9]*$/.test(value);
 metadata.eachRow((row,n)=>{
  if(n===1)return;
  const [sheet,excelRow,report_id,worker_id,process_id,machine_line_id,event_id]=headers.map((_,i)=>row.getCell(i+1).value);
  if(typeof sheet!=='string'||!sheet||sheet===metadata.name||!Number.isSafeInteger(excelRow)||excelRow<1||
    ![report_id,worker_id,process_id].every(validId)||![machine_line_id,event_id].every(v=>v===null||validId(v))) fail('RECONCILIATION_METADATA_INVALID');
  const target=book.getWorksheet(sheet);
  if(!target||excelRow>target.rowCount||typeof target.getRow(excelRow).getCell(1).value!=='number') fail('RECONCILIATION_METADATA_ORPHAN');
  const key=JSON.stringify([sheet,excelRow]);
  if(identities.has(key)) fail('RECONCILIATION_METADATA_DUPLICATE');
  identities.set(key,{report_id,worker_id,process_id,machine_line_id,event_id});
 });
 const rows=[];
 for(const sheetName of new Set([...TEMPLATE_SHEETS,'SẢN XUẤT 3',...expected.map(r=>r.sheet),...Array.from(identities.keys(),key=>JSON.parse(key)[0])])){
  const sheet=book.getWorksheet(sheetName); if(!sheet) continue;
  sheet.eachRow(row=>{
   if(typeof row.getCell(1).value!=='number') return;
   const worker=String(row.getCell(2).value??'');
   const key=JSON.stringify([sheetName,row.number]);
   const identity=identities.get(key);
   if(!identity) fail('RECONCILIATION_METADATA_ROW_REQUIRED');
   used.add(key);
   rows.push({sheet:sheetName,excel_row:row.number,worker_code:worker,...identity,work_date:dateKey(row.getCell(31).value),shift:row.getCell(5).value,
    machine_code:row.getCell(4).value??'',product_code:row.getCell(27).value??'',actual_output:row.getCell(29).value,
    tt_ok:row.getCell(52).value,tt_ng:row.getCell(53).value,worker_hours:row.getCell(7).value,worker_deduction_hours:row.getCell(10).value});
  });
 }
 if(used.size!==identities.size) fail('RECONCILIATION_METADATA_ORPHAN');
 return rows;
}
async function reconcileWorkbook({reports,snapshot,buffer}){
 if(!snapshot||!Array.isArray(snapshot.monthlySummary)) throw new TypeError('Independent monthly snapshot required');
 if(snapshot.mode==='production')requireProductionDatasets(snapshot);
 const expected=snapshotRows(reports);
 const book=new ExcelJS.Workbook(); await book.xlsx.load(buffer);
 const excelRows=readWorkbookRows(book,expected);
 const excelPhysicalMachineRows=parsePhysicalMachineMetadata(book);
 const physicalDefects=Object.hasOwn(snapshot,'expectedPhysicalEventDefects')||book.getWorksheet('_KTC_EVENT_DEFECTS_V1')
  ? {excelPhysicalEventDefects:parsePhysicalEventDefects(book,excelRows,excelPhysicalMachineRows)} : {};
 return reconcileProductionSnapshot({...snapshot,...physicalDefects,excelRows,excelExpectedRows:expected,excelPhysicalMachineRows,
  excelExpectedVisibleDetails:expectedVisibleDetails(reports),excelVisibleDetails:readVisibleDetails(book,excelRows),
  excelReportDetails:parseReportDetails(book,excelRows),
  excelMachineLineDetails:parseMachineLineDetails(book,excelRows),
  excelLegacyMachineDeductions:parseLegacyMachineDeductions(book,excelRows)});
}
module.exports={snapshotRows,workbookRows,reconcileWorkbook,readPhysicalMachineMetadata,parsePhysicalMachineMetadata,parseReportDetails,parseMachineLineDetails,parseLegacyMachineDeductions,parsePhysicalEventDefects};
