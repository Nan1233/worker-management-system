'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const backend=require('../domain/productionCalculationEngine.cjs');
const desktop=require('../../desktop/electron/productionCalculationEngine.cjs');
test('GC MACHINE worker calculation shares per-line target and output',()=>{
 const report={process_code:'GC',operation_mode:'MACHINE',training_percent_snapshot:50,machineLines:[{machine_time_hours:2,deduction_time_hours:0,standard_output:101,ok_quantity:90,ng_quantity:10}]};
 const settings={apply_training_percent:1};
 const a=backend.calculateProductionMetrics(report,settings),b=desktop.calculateProductionMetrics(report,settings);
 assert.equal(a.plannedOutput,101);assert.equal(a.enteredOutput,100);assert.equal(a.plannedOutput,b.plannedOutput);assert.equal(a.achievement,b.achievement);
});
