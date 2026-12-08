'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const ExcelJS=require('exceljs');
const {verify}=require('../scripts/verify-mai-field-export.cjs');
const {buildWorkerSplit}=require('../electron/excelExportContractPatch.v6.cjs');
const path=require('node:path');
const manifest={yearMonth:'2026-12',reports:[{id:101,worker_code:'0599',work_date:'2026-12-01',shift:'A'},{id:102,worker_code:'600',work_date:'2026-12-02',shift:'B'}]};
function fixture(){
 const wb=new ExcelJS.Workbook(),s=wb.addWorksheet('Mài'),m=wb.addWorksheet('_KTC_SYNC',{state:'veryHidden'});
 m.getCell('A1').value=JSON.stringify({processCode:'MAI',yearMonth:manifest.yearMonth,sheetName:s.name,columns:[{key:'id',index:50}]});
 manifest.reports.forEach((r,i)=>{const n=3+i;s.getCell(n,1).value=i+1;s.getCell('C'+n).value=r.worker_code;s.getCell('E'+n).value=r.shift;s.getCell('AK'+n).value=new Date(r.work_date+'T00:00:00Z');s.getCell(n,50).value=r.id;m.getCell(n,1).value=r.id;});
 return {wb,s,m};
}
test('matches complete approved identity manifest',()=>assert.equal(verify(fixture().wb,manifest).verifiedReports,2));
for(const [label,mutate] of [
 ['duplicate row',({s})=>s.getCell(4,50).value=101],
 ['missing row ID',({s})=>s.getCell(4,50).value=null],
 ['wrong worker',({s})=>s.getCell('C3').value='599'],
 ['wrong date',({s})=>s.getCell('AK3').value=new Date('2026-12-02T00:00:00Z')],
 ['wrong shift',({s})=>s.getCell('E3').value='C'],
 ['missing metadata',({m})=>m.getCell('A4').value=null],
 ['unknown ID',({s})=>s.getCell(4,50).value=103]
])test('rejects '+label,()=>{const f=fixture();mutate(f);assert.throws(()=>verify(f.wb,manifest));});
test('checks actual v6 MAI export against independent expected identity list',async()=>{
 const reports=manifest.reports.map(r=>({...r,full_name:'Synthetic fixture',machine_no:'1',product_code:'P01',status:'approved',dataSource:'production_reports',isApprovedDatabaseRecord:true,created_at:r.work_date+'T10:30:00',calculationSnapshot:{trainingFactor:1,standard:500,workingTime:8,actualTime:7,deductionTime:1,ok:99,allNg:1,countedNg:1,enteredOutput:100,adjustedOutput:100,outputPerHour:12.5,achievement:0.025,ngRate:0.01},defects:[],deductions:[]}));
 const built=await buildWorkerSplit({appPath:path.resolve(__dirname,'..'),date:'2026-12-01',payload:{yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',partialProcessData:true,selectedProcessCodes:['MAI'],processes:{MAI:{reports}}}});
 assert.equal(built.processes.length,1);const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.processes[0].buffer);assert.equal(verify(wb,manifest).verifiedReports,2);
});

const {METRIC_COLUMNS}=require('../scripts/verify-mai-field-export.cjs');
const metrics={machine:'1',training:1,workingHours:8,actualHours:8,deductionHours:1,product:'P01',targetQuantity:4000,output:100,achievement:0.025,outputPerHour:12.5,ok:99,ng:1,ngRate:0.01};
function metricFixture(){
 const f=fixture();
 const expected={...manifest,verifyMetrics:true,reports:manifest.reports.map(r=>({...r,metrics:{...metrics}}))};
 for(const n of [3,4])for(const [key,col] of Object.entries(METRIC_COLUMNS))f.s.getCell(col+n).value=metrics[key];
 return {...f,expected};
}
test('accepts all 13 independent expected metrics',()=>{
 const f=metricFixture();assert.equal(verify(f.wb,f.expected).metricsVerified,true);
});
for(const [key,col] of Object.entries(METRIC_COLUMNS))test('rejects wrong MAI metric '+key,()=>{
 const f=metricFixture();f.s.getCell(col+3).value=typeof metrics[key]==='number'?metrics[key]+0.1:'WRONG';
 assert.throws(()=>verify(f.wb,f.expected),new RegExp('Mismatch '+key));
});
test('rejects missing independent metric',()=>{const f=metricFixture();delete f.expected.reports[0].metrics.ok;assert.throws(()=>verify(f.wb,f.expected),/Missing independent expected metric/);});
test('accepts valid cached formula result',()=>{const f=metricFixture();f.s.getCell('AH3').value={formula:'J3*500',result:4000};assert.equal(verify(f.wb,f.expected).metricsVerified,true);});
test('rejects formula missing cached result',()=>{const f=metricFixture();f.s.getCell('AH3').value={formula:'J3*500'};assert.throws(()=>verify(f.wb,f.expected),/Mismatch targetQuantity/);});
test('rejects cached incorrect formula result',()=>{const f=metricFixture();f.s.getCell('AH3').value={formula:'J3*500',result:3000};assert.throws(()=>verify(f.wb,f.expected),/Mismatch targetQuantity/);});
