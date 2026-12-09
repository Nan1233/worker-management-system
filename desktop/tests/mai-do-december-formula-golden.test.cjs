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
