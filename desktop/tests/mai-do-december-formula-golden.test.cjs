'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {calculateProductionMetrics} = require('../electron/productionCalculationEngine.cjs');
const {calculateProductionOutput} = require('../../shared/productionOutput.cjs');
// Synthetic values, independently evaluated from December 2026 workbook formulas.
// TT Đo I220=H220-K220; AC220=I220*G220*SUMIF(standard ranges);
// AE220=AD220/AC220; AG220=AD220/I220; AH220=AD220-AI220;
// AI220=SUM(AK220:AY220); AJ220=AI220/AD220.
// Restrict to full training, unique matching standard, nonzero time and output.
test('DO workbook row arithmetic: synthetic approved snapshot at 100% training',()=>{
 const report={process_code:'DO',operation_mode:'MANUAL',total_time:8,deduction_time:1,actual_time:7,standard_output:100,training_percent_snapshot:100,tt_ok:675,tt_ng:25,actual_output:700,defects:[{quantity:10},{quantity:15}]};
 const output=calculateProductionOutput({ok:675,defects:report.defects});
 assert.equal(output.actualOutput,700);
 assert.equal(output.totalNg,25);
 const m=calculateProductionMetrics(report);
 assert.equal(m.actualTime,7);
 assert.equal(m.plannedOutput,700);
 assert.equal(m.outputPerHour,100);
 assert.equal(m.achievement,1);
 assert.equal(m.ok,675);
 assert.equal(m.allNg,25);
 assert.equal(m.ngRate,25/700);
});
// TT Mài J368=I368-L368; AG368=J368*H368*standard;
// AI368=AH368/AG368; AK368=AH368/J368; AL368=AH368-AM368;
// AM368=SUM(AN368:BA368).
test('MAI single-row arithmetic: synthetic approved snapshot at 100% training',()=>{
 const m=calculateProductionMetrics({process_code:'MAI',operation_mode:'MANUAL',total_time:6,deduction_time:2,actual_time:4,standard_output:125,training_percent_snapshot:100,tt_ok:475,tt_ng:5,actual_output:480});
 assert.equal(m.actualTime,4);
 assert.equal(m.plannedOutput,500);
 assert.equal(m.achievement,.96);
 assert.equal(m.outputPerHour,120);
 assert.equal(m.ok,475);
 assert.equal(m.allNg,5);
});

const {buildCommonProcessExcelRowValues}=require('../../backend/services/commonProcessExcelRowValues');
const { _private: {getMetrics,writeRow,LAYOUTS} }=require('../electron/companyExcelLocal.cjs');
const ExcelJS=require('exceljs');
// Workbook TT Mài AG846/AG1479 and TT Đo AC406/AC1430 confirm factor
// in denominator, not numerator. Synthetic inputs, no company records.
for(const code of ['MAI','DO']){
 for(const [percent,target,ratio] of [[50,400,1.5],[80,640,.9375],[100,800,.75],[0,0,null],[1,8,75]]){
  test(code+' training '+percent+'% across report/export paths',()=>{
   const r={process_code:code,operation_mode:'MANUAL',actual_time:8,total_time:8,deduction_time:0,actual_output:600,tt_ok:590,tt_ng:10,standard_output:100,training_percent_snapshot:percent,training_percent:99,defects:[{quantity:10}],excelExportTimes:{actualHours:8,totalHours:8,deductionHours:0,deductions:[]}};
   const m=calculateProductionMetrics(r);
   assert.equal(m.plannedOutput,target);assert.equal(m.achievement,ratio);assert.equal(m.adjustedOutput,600);
   const row=buildCommonProcessExcelRowValues(r,[],[],0);
   assert.equal(row[27],target);assert.equal(row[29],ratio);
   const e=getMetrics(r);assert.equal(e.plannedOutput,target);assert.equal(e.achievement,ratio);
  });
 }
 test(code+' plan cell: empty/static/formula',()=>{
  const r={process_code:code,actual_time:8,total_time:8,deduction_time:0,actual_output:600,tt_ok:600,tt_ng:0,standard_output:100,training_percent_snapshot:80,work_date:'2026-12-01'};
  const sheet=new ExcelJS.Workbook().addWorksheet('synthetic');
  const layout=LAYOUTS[code];
  for(const [i,value] of [[1,null],[2,100],[3,{formula:'8*100*0.8',result:640}]]){
   sheet.getRow(i).getCell(layout.fixed.standardOutput).value=value;
   writeRow(sheet,i,r,layout,[],[],1);
   const cell=sheet.getRow(i).getCell(layout.fixed.standardOutput);
   if(i===3){assert.equal(cell.value.formula,'8*100*0.8');assert.equal(cell.value.result,640);}else assert.equal(cell.value,640);
  }
 });
}

const {calculateReportPerformance}=require('../../backend/services/machinePerformanceService');
for(const code of ['MAI','DO']){
 for(const [percent,target,ratio] of [[0,0,null],[50,400,1.5],[80,640,.9375],[85,680,600/680],[100,800,.75]]){
  test(code+' machine capacity remains physical; worker plan '+percent+'%',()=>{
   const report={process_code:code,operation_mode:'MACHINE',actual_time:8,total_time:8,deduction_time:0,standard_output:100,actual_output:600,tt_ok:590,tt_ng:10,training_percent_snapshot:percent};
   const machineLines=[{machine_time_hours:8,standard_output:100,maximum_output:800,ok_quantity:590,ng_quantity:10}];
   const performance=calculateReportPerformance({report,machineLines});
   const m=calculateProductionMetrics({...report,...performance});
   assert.equal(performance.machinePerformance.maximum_output,800);
   assert.equal(m.plannedOutput,target);
   assert.equal(m.achievement,ratio);
   assert.equal(m.adjustedOutput,600);
   assert.equal(m.actualTime,8);
  });
 }
}

const {calculateMaiDoMonthlyScore}=require('../../shared/productionMetricPrimitives.cjs');
// TỔNG ĐIỂM!I6/R6: strict > at 85/90/95, inclusive at 80/101.
for(const [output,score] of [[7999,0],[8000,10],[8500,10],[8501,15],[9000,15],[9001,20],[9500,20],[9501,25],[10000,25],[10100,30],[10200,30]]){
 test('MAI DO monthly score '+output+'/10000',()=>{
  assert.equal(calculateMaiDoMonthlyScore([{output,plannedOutput:10000}]).score,score);
 });
}
test('monthly score uses ratio of sums, not average of row ratios',()=>{
 const m=calculateMaiDoMonthlyScore([{output:100,plannedOutput:100},{output:720,plannedOutput:900}]);
 assert.equal(m.achievement,.82);assert.equal(m.score,10);
});
test('monthly score does not fabricate missing/zero-plan results',()=>{
 for(const rows of [[],[{output:10,plannedOutput:0}],[{output:10,plannedOutput:null}],[{output:null,plannedOutput:10}]]){
  assert.equal(calculateMaiDoMonthlyScore(rows).score,null);
 }
});

for (const code of ['MAI','DO']) {
 test(code+' preserves authored formulas while refreshing stale report time caches',()=>{
  const sheet=new ExcelJS.Workbook().addWorksheet('synthetic');
  const layout=LAYOUTS[code], fixed=layout.fixed;
  assert.deepEqual([fixed.totalTime,fixed.actualTime,fixed.deductionTotal],code==='MAI'?[9,10,11]:[8,9,10]);
  const row=sheet.getRow(4);
  const formula=code==='MAI'?'I4-K4':'H4-J4';
  row.getCell(fixed.actualTime).value={formula,result:1.25};
  const r={process_code:code,total_time:3.25,actual_time:3,deduction_time:0.25,standard_output:100,training_percent_snapshot:50,tt_ok:70,tt_ng:0,actual_output:70,deductions:[{deduction_type_id:101,hours:0.25}],work_date:'2026-12-01'};
  writeRow(sheet,4,r,layout,[{id:101}],[],1);
  assert.equal(row.getCell(fixed.totalTime).value,3.25);
  assert.deepEqual(row.getCell(fixed.actualTime).value,{formula,result:3});
  assert.equal(row.getCell(fixed.deductionTotal).value,0.25);
  writeRow(sheet,4,{...r,total_time:3,deduction_time:0,deductions:[]},layout,[{id:101}],[],1);
  assert.equal(row.getCell(fixed.deductionTotal).value,0);
  assert.deepEqual(row.getCell(fixed.actualTime).value,{formula,result:3});
 });
}

test('ExcelJS 4.4.0 formula zero survives native serialization and readback',async()=>{
 const JSZip=require('jszip');
 const book=new ExcelJS.Workbook();
 const sheet=book.addWorksheet('minimal');
 sheet.getCell('A1').value={formula:'1-1',result:0};
 sheet.getCell('A2').value={formula:'1+1',result:2};
 sheet.getCell('A3').value={formula:'1-1'};
 assert.equal(sheet.getCell('A1').result,0);
 assert.equal(sheet.getCell('A2').result,2);
 assert.equal(sheet.getCell('A3').result,undefined);
 const bytes=await book.xlsx.writeBuffer();
 const zip=await JSZip.loadAsync(bytes);
 const xml=await zip.file('xl/worksheets/sheet1.xml').async('string');
 assert.match(xml,/<c\b[^>]*r="A1"[^>]*><f>1-1<\/f><v>0<\/v><\/c>/);
 assert.match(xml,/<c\b[^>]*r="A2"[^>]*><f>1\+1<\/f><v>2<\/v><\/c>/);
 const read=new ExcelJS.Workbook();await read.xlsx.load(bytes);
 const actual=read.getWorksheet('minimal');
 assert.equal(actual.getCell('A1').formula,'1-1');
 assert.equal(actual.getCell('A1').result,0);
 assert.equal(actual.getCell('A2').result,2);
 assert.equal(actual.getCell('A3').result,undefined);
});

test('materialized shared formulas preserve zero, nonzero and absent cached results',async()=>{
 const {materializeSharedFormulas}=require('../electron/companyExcelLocal.cjs')._private;
 const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('shared');
 sheet.getCell('A1').value={formula:'B1-B1',result:0,shareType:'shared',ref:'A1:A3'};
 sheet.getCell('A2').value={sharedFormula:'A1',result:2};
 sheet.getCell('A3').value={sharedFormula:'A1',result:0};
 sheet.getCell('A4').value={sharedFormula:'A1'};
 materializeSharedFormulas(book);
 assert.equal(sheet.getCell('A1').result,0);
 assert.equal(sheet.getCell('A2').result,2);
 assert.equal(sheet.getCell('A3').result,0);
 assert.equal(sheet.getCell('A3').formula,'B3-B3');
 assert.equal(sheet.getCell('A4').result,null);
 const reloaded=new ExcelJS.Workbook();await reloaded.xlsx.load(await book.xlsx.writeBuffer());
 assert.equal(reloaded.getWorksheet('shared').getCell('A3').result,0);
 assert.equal(reloaded.getWorksheet('shared').getCell('A2').result,2);
});
