'use strict';
const {savedMapping,summarizeSaved}=require('./xlbvSavedSummary.cjs');
const {project}=require('./xlbvMappingCandidate.cjs');
// Supplemental read-only snapshot sheets; the managed worksheet and sync IDs
// stay intact. H4 is per worker/month, never a cross-worker score.
function addXlbvSnapshotSheets(workbook,reports,yearMonth,options={}){
 const names=options.hidden?{'tt':'_KTC_XLBV_TT','BÊN NGOÀI':'_KTC_XLBV_OUTSIDE','TỔNG ĐIỂM':options.visibleScore?'TỔNG ĐIỂM':'_KTC_XLBV_SCORE'}:{};
 const sourceRows=new Map((options.sourceRows||[]).map(r=>[String(r.id),r.row]));
 const sheets={};
 for(const name of ['tt','BÊN NGOÀI','TỔNG ĐIỂM']){
  if(workbook.getWorksheet(names[name]||name))throw new Error('XLBV snapshot sheet name conflict: '+name);
  sheets[name]=workbook.addWorksheet(names[name]||name,options.hidden?{state:name==='TỔNG ĐIỂM'&&options.visibleScore?'visible':'veryHidden'}:{});
 }
 const headers=['ID','Mã NV','Tên NV','Ngày','Ca','Mã SP','Phân loại','Nội dung','I - Hệ số','Giới hạn giờ','Định mức/h','K - Giờ công','L - Giờ KH','OK','O - Kế hoạch','P - Sản lượng','Q - Năng suất','NG'];
 for(const name of ['tt','BÊN NGOÀI']){const sh=sheets[name];sh.addRow(headers);sh.getColumn(9).numFmt='0.00%';sh.getColumn(17).numFmt='0.00%';sh.views=[{state:'frozen',ySplit:1}];}
 workbook.calcProperties.fullCalcOnLoad=true;
 const groups=new Map();
 for(const report of reports){
  const m=savedMapping(report);
  const date=report.work_date instanceof Date?report.work_date.toISOString().slice(0,10):String(report.work_date??'').slice(0,10);
  const month=date.slice(0,7);
  if(month!==yearMonth)continue;
  const p=m?project(m,{maxReportHours:m.maxReportHours}):null;
  const sh=sheets[m?.classification==='OUTSIDE'?'BÊN NGOÀI':'tt'];
  const row=sh.addRow([report.id??null,report.worker_code??null,report.full_name??report.worker_name??null,date,report.shift??null,report.product_name??null,m?.classification??null,m?.description??null,m?.trainingFactor??null,m?.maxReportHours??null,m?.hourlyRate??null,report.actual_time==null?null:Number(report.actual_time),m?.eligibleHours??null,report.tt_ok==null?null:Number(report.tt_ok),p?.plannedOutput??null,report.actual_output==null?null:Number(report.actual_output),p?.achievement??null,report.tt_ng==null?null:Number(report.tt_ng)]);
  if(m?.classification==='DIRECT'){
   const n=row.number;
   const sourceRow=sourceRows.get(String(report.id));
   if(options.sourceSheet&&sourceRow){
    const source="'"+options.sourceSheet.name.replace(/'/g,"''")+"'!";
    const inputs="'_KTC_XLBV_INPUTS'!";
    for(const [col,formula,result] of [[9,(options.trainingColumn?source+options.trainingColumn:inputs+'D')+sourceRow,m.trainingFactor],[11,inputs+'C'+sourceRow,m.hourlyRate],[12,source+options.hoursColumn+sourceRow,m.workerHours],[13,(options.eligibleColumn?source+options.eligibleColumn:inputs+'B')+sourceRow,m.eligibleHours],[16,source+options.outputColumn+sourceRow,m.output]])row.getCell(col).value={formula,result};
   }
   const valid=`AND(G${n}="DIRECT",COUNT(I${n}:M${n})=5,I${n}>=0,I${n}<=1,J${n}>0,K${n}>=0,L${n}>=0,L${n}<=J${n},M${n}>=0,M${n}<=L${n})`;
   row.getCell(15).value={formula:`IF(${valid},I${n}*M${n}*K${n},"")`,result:p.plannedOutput??''};
   row.getCell(17).value={formula:`IF(AND(ISNUMBER(O${n}),O${n}>0,ISNUMBER(P${n}),P${n}>=0,INT(P${n})=P${n}),P${n}/O${n},"")`,result:p.achievement??''};
  }
  const id=report.worker_id;if(id==null)continue;
  const key=String(id)+':'+month;if(!groups.has(key))groups.set(key,{id,code:report.worker_code,month,rows:[],directRows:[]});groups.get(key).rows.push(report);
  if(m?.classification==='DIRECT')groups.get(key).directRows.push(row.number);
 }
 const sum=sheets['TỔNG ĐIỂM'];sum.getRow(3).values=['ID NV','Mã NV','Tháng','Giờ trực tiếp','Kế hoạch','Sản lượng trực tiếp','Năng suất','Điểm','Giờ gián tiếp','Giờ ngoài','Chưa xác định'];
 for(const g of groups.values()){
  const m=summarizeSaved(g.rows);
  const row=sum.addRow([g.id,g.code,g.month,m.hours.DIRECT,m.E4,m.F4,m.G4,m.H4,m.hours.INDIRECT,m.hours.OUTSIDE,m.unresolvedCount]);
  const n=row.number;
  // Explicit saved direct row identities: never aggregate outside, indirect, legacy or another worker.
  // Use contiguous ranges where possible to limit formula length without adding visible columns.
  const ranges=[];for(const x of g.directRows){const last=ranges.at(-1);if(last&&last[1]+1===x)last[1]=x;else ranges.push([x,x]);}
  const refs=col=>ranges.map(([a,b])=>`'${names.tt||'tt'}'!${col}${a}:${col}${b}`).join(',');
  const available=g.directRows.length>0;
  const plan=available?`IF(AND(K${n}=0,COUNT(${refs('O')})=${g.directRows.length}),SUM(${refs('O')}),"")`:'""';
  const output=available?`IF(AND(ISNUMBER(E${n}),COUNT(${refs('P')})=${g.directRows.length}),SUM(${refs('P')}),"")`:'""';
  if(available)row.getCell(4).value={formula:`SUM(${refs('L')})`,result:m.hours.DIRECT};
  row.getCell(5).value={formula:plan,result:m.E4??''};
  row.getCell(6).value={formula:output,result:m.F4??''};
  row.getCell(7).value={formula:`IF(AND(ISNUMBER(E${n}),E${n}>0,ISNUMBER(F${n})),F${n}/E${n},"")`,result:m.G4??''};
  row.getCell(8).value={formula:`IF(ISNUMBER(G${n}),IF(G${n}>=1.01,30,IF(G${n}>0.95,25,IF(G${n}>0.9,20,IF(G${n}>0.85,15,IF(G${n}>=0.8,10,0))))),"")`,result:m.H4??''};
 }
 sum.getColumn(7).numFmt='0.00%';sum.views=[{state:'frozen',ySplit:3}];
 for(const sh of Object.values(sheets)){const header=sh.getRow(sh===sum?3:1);header.font={bold:true};sh.columns.forEach(c=>{c.width=20;});}
}
module.exports={addXlbvSnapshotSheets};
