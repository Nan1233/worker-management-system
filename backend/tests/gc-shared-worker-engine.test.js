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


test('GC shared engine preserves unknown inputs and explicit zero',()=>{
 const settings={apply_training_percent:1};
 const base={process_code:'GC',operation_mode:'MACHINE',training_percent_snapshot:100};
 const line={machine_time_hours:2,deduction_time_hours:0,standard_output:100,ok_quantity:10,ng_quantity:0};
 for(const [patch,snapshot,plan,output] of [[{machine_time_hours:null},100,null,10],[{machine_time_hours:-1},100,null,10],[{deduction_time_hours:3},100,null,10],[{standard_output:null},100,null,10],[{standard_output:0},100,0,10],[{ng_quantity:null},100,200,null],[{},0,0,10],[{},null,null,10],[{},101,null,10]]){
  const report={...base,training_percent_snapshot:snapshot,machineLines:[{...line,...patch}]};
  for(const engine of [backend,desktop]){const m=engine.calculateProductionMetrics(report,settings);assert.equal(m.plannedOutput,plan);assert.equal(m.enteredOutput,output);assert.equal(m.trainingSnapshotAvailable,snapshot!==null&&snapshot<=100);}
 }
});
