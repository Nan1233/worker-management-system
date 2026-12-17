'use strict';
const ExcelJS = require('exceljs');
const {dateKey,prepareCommonProcessExcelReports}=require('./commonProcessExcelReportPreparation');
const {TEMPLATE_SHEETS,groupReportsByProcessSheet}=require('./commonProcessExcelGrouping');
const {reconcileProductionSnapshot}=require('./productionReconciliationService');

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
 const identities=new Map();
 for(const r of expected){
  const k=JSON.stringify([r.sheet,r.worker_code]);
  const old=identities.get(k);
  if(old&&(String(old.worker_id)!==String(r.worker_id)||String(old.process_id)!==String(r.process_id))) throw new Error('RECONCILIATION_AMBIGUOUS_WORKER');
  identities.set(k,r);
 }
 const rows=[];
 for(const sheetName of new Set([...TEMPLATE_SHEETS,'SẢN XUẤT 3',...expected.map(r=>r.sheet)])){
  const sheet=book.getWorksheet(sheetName); if(!sheet) continue;
  sheet.eachRow(row=>{
   if(typeof row.getCell(1).value!=='number') return;
   const worker=String(row.getCell(2).value??'');
   const identity=identities.get(JSON.stringify([sheetName,worker]));
   rows.push({sheet:sheetName,excel_row:row.number,worker_code:worker,worker_id:identity?.worker_id??('unknown:'+worker),
    process_id:identity?.process_id??null,work_date:dateKey(row.getCell(31).value),shift:row.getCell(5).value,
    machine_code:row.getCell(4).value??'',product_code:row.getCell(27).value??'',actual_output:row.getCell(29).value,
    tt_ok:row.getCell(52).value,tt_ng:row.getCell(53).value,worker_hours:row.getCell(7).value,worker_deduction_hours:row.getCell(10).value});
  });
 }
 return rows;
}
async function reconcileWorkbook({reports,snapshot,buffer}){
 if(!snapshot||!Array.isArray(snapshot.monthlySummary)) throw new TypeError('Independent monthly snapshot required');
 const expected=snapshotRows(reports);
 const excelRows=await workbookRows(buffer,expected);
 return reconcileProductionSnapshot({...snapshot,excelRows,excelExpectedRows:expected});
}
module.exports={snapshotRows,workbookRows,reconcileWorkbook};
