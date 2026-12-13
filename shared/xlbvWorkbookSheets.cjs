'use strict';
const {savedMapping,summarizeSaved}=require('./xlbvSavedSummary.cjs');
const {project}=require('./xlbvMappingCandidate.cjs');
// Supplemental read-only snapshot sheets; the managed worksheet and sync IDs
// stay intact. H4 is per worker/month, never a cross-worker score.
function addXlbvSnapshotSheets(workbook,reports,yearMonth){
 const sheets={};
 for(const name of ['tt','BÊN NGOÀI','TỔNG ĐIỂM']){
  if(workbook.getWorksheet(name))throw new Error('XLBV snapshot sheet name conflict: '+name);
  sheets[name]=workbook.addWorksheet(name);
 }
 const headers=['ID','Mã NV','Tên NV','Ngày','Ca','Mã SP','Phân loại','Nội dung','I - Hệ số','Giới hạn giờ','Định mức/h','K - Giờ công','L - Giờ KH','OK','O - Kế hoạch','P - Sản lượng','Q - Năng suất','NG'];
 for(const name of ['tt','BÊN NGOÀI']){const sh=sheets[name];sh.addRow(headers);sh.getColumn(9).numFmt='0.00%';sh.getColumn(17).numFmt='0.00%';sh.views=[{state:'frozen',ySplit:1}];}
 const groups=new Map();
 for(const report of reports){
  const m=savedMapping(report);
  const date=report.work_date instanceof Date?report.work_date.toISOString().slice(0,10):String(report.work_date??'').slice(0,10);
  const month=date.slice(0,7);
  if(month!==yearMonth)continue;
  const p=m?project(m,{maxReportHours:m.maxReportHours}):null;
  const sh=sheets[m?.classification==='OUTSIDE'?'BÊN NGOÀI':'tt'];
  sh.addRow([report.id??null,report.worker_code??null,report.full_name??report.worker_name??null,date,report.shift??null,report.product_name??null,m?.classification??null,m?.description??null,m?.trainingFactor??null,m?.maxReportHours??null,m?.hourlyRate??null,report.actual_time==null?null:Number(report.actual_time),m?.eligibleHours??null,report.tt_ok==null?null:Number(report.tt_ok),p?.plannedOutput??null,report.actual_output==null?null:Number(report.actual_output),p?.achievement??null,report.tt_ng==null?null:Number(report.tt_ng)]);
  const id=report.worker_id;if(id==null)continue;
  const key=String(id)+':'+month;if(!groups.has(key))groups.set(key,{id,code:report.worker_code,month,rows:[]});groups.get(key).rows.push(report);
 }
 const sum=sheets['TỔNG ĐIỂM'];sum.getRow(3).values=['ID NV','Mã NV','Tháng','Giờ trực tiếp','Kế hoạch','Sản lượng trực tiếp','Năng suất','Điểm','Giờ gián tiếp','Giờ ngoài','Chưa xác định'];
 for(const g of groups.values()){const m=summarizeSaved(g.rows);sum.addRow([g.id,g.code,g.month,m.hours.DIRECT,m.E4,m.F4,m.G4,m.H4,m.hours.INDIRECT,m.hours.OUTSIDE,m.unresolvedCount]);}
 sum.getColumn(7).numFmt='0.00%';sum.views=[{state:'frozen',ySplit:3}];
 for(const sh of Object.values(sheets)){const header=sh.getRow(sh===sum?3:1);header.font={bold:true};sh.columns.forEach(c=>{c.width=20;});}
}
module.exports={addXlbvSnapshotSheets};
