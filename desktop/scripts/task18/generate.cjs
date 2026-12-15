'use strict';
// Offline synthetic exports only. No API, database or credentials.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {buildProcessWorkbookLocal}=require('../../electron/monthlyWorkbookLocal.cjs');
const ExcelJS=require('exceljs'); // producer/metadata locator only, NEVER calculation evidence
const cases=[
 ['GC',1,'Gia công','AC','AF','AG','AB','AD',100,2,190,0,200,.95],
 ['MAI',2,'Mài','AI','AM','AN','AH','AJ',100,2,190,0,200,.95],
 ['DO',3,'Đo','AE','AI','AJ','AD','AF',100,2,190,0,200,.95],
 ['K1',4,'KIỂM 1','P','T','U','O','Q',100,2,190,0,200,.95],
 ['K2',5,'KIỂM 2','Z','AD','AE','Y','AA',100,2,190,0,200,.95],
 ['CAN',8,'Cán','K',null,'O','J','L',100,2,12.5,.15,200,.0625],
 ['EP',7,'Ép','L',null,'P','K','M',100,2,190,0,200,.95],
 ['XLBV',6,'XLBV','Q','K','U','P','R',80,2,40,0,0,null],
 ['SX3',9,'SẢN XUẤT 3','P','S','T','N','Q',100,2,40,0,200,.2]
];
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function main(){
 const root=path.resolve(process.argv[2]||'');assert.ok(process.argv[2],'explicit new output directory required');
 fs.mkdirSync(root,{recursive:false});const manifest={schema:1,synthetic:true,date:'2026-12-14',cases:[]};
 for(const [code,pid,sheet,output,ok,ng,plan,ratio,rate,hours,qty,bad,expected,achievement] of cases){
  const id=18000+pid,good=qty-bad;
  const report={id,worker_id:pid,worker_code:'OF'+pid,full_name:'Synthetic OF '+code,process_code:code,process_id:pid,work_date:manifest.date,created_at:manifest.date+'T01:00:00Z',updated_at:manifest.date+'T02:00:00Z',shift:'A',status:'approved',dataSource:'production_reports',isApprovedDatabaseRecord:true,operation_mode:'MANUAL',operation_type:'CUT',machine_no:'OF-M',product_code:'OF-P',product_name:'OF-P',total_time:hours,actual_time:hours,deduction_time:0,standard_output:rate,training_percent_snapshot:100,training_percent:100,actual_output:qty,tt_ok:good,tt_ng:bad,deductions:[],defects:bad?[{defect_type_code:'CAN01',defect_type_name:'CAN01',defect_quantity:bad}]:[],note:'synthetic only'};
  if(code==='XLBV')report.extra_data={xlbv_mapping_v1:{version:'xlbv-v1',classification:'DIRECT',maxReportHours:12,eligibleHours:0,workerHours:2,hourlyRate:80,trainingFactor:1,output:40,ok:40,ng:0}};
  if(code==='K2')report.extra_data={k2_shortage_hours:0};
  const payload={yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{[code]:{reports:[report]}}};
  const built=await buildProcessWorkbookLocal({date:manifest.date,payload,processCode:code});
  const file=path.join(root,code+'.xlsx');fs.writeFileSync(file,built.buffer,{flag:'wx'});
  const book=new ExcelJS.Workbook();await book.xlsx.load(built.buffer);
  const data=book.getWorksheet(sheet),sync=book.getWorksheet('_KTC_SYNC');assert.ok(data&&sync,code+' sheet/metadata');
  const meta=JSON.parse(sync.getCell('A1').value),idCol=meta.columns.find(c=>c.key==='id').index;let rows=[];data.eachRow(row=>{if(row.getCell(idCol).value===id)rows.push(row.number)});assert.equal(rows.length,1,code+' id');
  const row=rows[0],cells={[output+row]:qty,[ng+row]:bad,[plan+row]:expected,[ratio+row]:achievement};if(ok)cells[ok+row]=good;
  // Expected values are literal independent inputs, never cached formula results.
  // K2/MAI/DO/GC target uses 100% and 2h, CAN fractional output, XLBV zero plan.
  const checks=Object.entries(cells).map(([address,value])=>({address,value,formula:address===ratio+row}));
  manifest.cases.push({code,file:code+'.xlsx',sheet,id,row,idCol,checks,sha256:sha(file),syncA1:sync.getCell('A1').value,score:code==='SX3'?null:undefined});
 }
 fs.writeFileSync(path.join(root,'manifest.json'),JSON.stringify(manifest,null,2));console.log('TASK18_SYNTHETIC_EXPORTS_READY '+manifest.cases.length);
}
main().catch(e=>{console.error(e);process.exitCode=1});
