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

// The physical machine snapshot is not the Worker credit source, even when present.
test('GC MACHINE worker metrics win over unrelated physical machinePerformance snapshot',()=>{
 const report={process_code:'GC',operation_mode:'MACHINE',training_percent_snapshot:50,
  actual_time:0,actual_output:0,tt_ok:0,tt_ng:0,
  machinePerformance:{machine_count:1,maximum_output:9999,counted_output:8888,machine_time_hours:12},
  machineLines:[{machine_time_hours:2,deduction_time_hours:0.5,standard_output:100,ok_quantity:100,ng_quantity:5}]};
 const settings={apply_training_percent:1};
 const backendMetrics=backend.calculateProductionMetrics(report,settings);
 const desktopMetrics=desktop.calculateProductionMetrics(report,settings);
 for(const key of ['actualTime','enteredOutput','adjustedOutput','plannedOutput','achievement','outputPerHour','ok','allNg']){
  assert.equal(backendMetrics[key],desktopMetrics[key],key);
 }
 assert.equal(backendMetrics.actualTime,1.5);
 assert.equal(backendMetrics.enteredOutput,105);
 assert.equal(backendMetrics.plannedOutput,75);
 assert.equal(backendMetrics.hasMachinePerformance,false);
 assert.equal(backendMetrics.physicalOutput,null);
 assert.equal(backendMetrics.physicalCapacity,null);
 assert.equal(desktopMetrics.physicalOutput,null);
 assert.equal(desktopMetrics.physicalCapacity,null);
});

test('GC MACHINE unknown worker line cannot fall through to physical capacity',()=>{
 const report={process_code:'GC',operation_mode:'MACHINE',training_percent_snapshot:100,
  machinePerformance:{machine_count:1,maximum_output:5000,counted_output:4000},
  machineLines:[{machine_time_hours:null,deduction_time_hours:0,standard_output:100,ok_quantity:1,ng_quantity:0}]};
 const b=backend.calculateProductionMetrics(report,{apply_training_percent:1});
 const d=desktop.calculateProductionMetrics(report,{apply_training_percent:1});
 assert.equal(b.plannedOutput,null);
 assert.equal(b.plannedOutput,d.plannedOutput);
 assert.equal(b.enteredOutput,1);
 assert.equal(b.physicalCapacity,null);
});

test('GC MACHINE missing worker lines is unknown in Backend and Desktop, not physical output',()=>{
 const report={process_code:'GC',operation_mode:'MACHINE',actual_time:0,actual_output:0,tt_ok:0,tt_ng:0,
  training_percent_snapshot:100,machinePerformance:{machine_count:1,maximum_output:9000,counted_output:7000}};
 for(const engine of [backend,desktop]){
  const metrics=engine.calculateProductionMetrics(report,{apply_training_percent:1});
  for(const key of ['workingTime','deductionTime','actualTime','enteredOutput','adjustedOutput','ok','allNg','plannedOutput','achievement','physicalOutput','physicalCapacity']){
   assert.equal(metrics[key],null,key);
  }
  assert.equal(metrics.hasMachinePerformance,false);
 }
});
