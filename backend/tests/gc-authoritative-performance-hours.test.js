'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateReportPerformance } = require('../services/machinePerformanceService');
const calculate = (gross, deduction, events) => calculateReportPerformance({
  report: { process_code: 'GC', operation_mode: 'MACHINE', actual_time: 99,
    worker_group_total_hours: gross, worker_group_deduction_hours: deduction },
  machineLines: [1, 2].map(machine_event_id => ({ machine_event_id, machine_time_hours: 4, standard_output: 5, ok_quantity: 10 })),
  physicalEvents: events
});
const events = new Map([[1,{machine_time_hours:8,physical_deduction_hours:1}],[2,{machine_time_hours:6,physical_deduction_hours:0.5}]]);
test('worker and machine net hours are independent', () => {
  const r = calculate(8,0.5,events);
  assert.equal(r.workerPerformance.actual_worker_hours,7.5);
  assert.equal(r.machinePerformance.total_machine_hours,12.5);
  assert.equal(r.machinePerformance.maximum_output,62.5);
});
test('zero worker hours are not replaced by machine hours', () => {
  assert.equal(calculate(0,0,events).workerPerformance.actual_worker_hours,0);
});
test('missing worker group and missing physical event remain independently unknown', () => {
  const r = calculate(null,0,events);
  assert.equal(r.workerPerformance.actual_worker_hours,null);
  assert.equal(r.workerPerformance.efficiency_percent,null);
  assert.equal(r.machinePerformance.total_machine_hours,12.5);
  const missing = calculate(8,0.5,new Map());
  assert.equal(missing.machinePerformance.total_machine_hours,null);
  assert.equal(missing.machinePerformance.maximum_output,null);
  assert.equal(missing.machinePerformance.efficiency_percent,null);
  assert.equal(missing.workerPerformance.actual_worker_hours,7.5);
});
test('unknown physical deduction propagates', () => {
  const r = calculate(8,0,new Map([[1,{machine_time_hours:8,physical_deduction_hours:null}], [2,events.get(2)]]));
  assert.equal(r.machinePerformance.total_machine_hours,null);
});

test('legacy GC machine rows without independent attendance remain unknown',()=>{
 const result=calculateReportPerformance({report:{process_id:1,operation_mode:'MACHINE',actual_time:0},machineLines:[{machine_time_hours:20,standard_output:10,ok_quantity:50}]});
 assert.equal(result.workerPerformance.actual_worker_hours,null);
 assert.equal(result.workerPerformance.efficiency_percent,null);
});

test('monthly and process Excel callers preserve distinct worker and machine deductions',()=>{
 const fs=require('node:fs'),path=require('node:path');
 for(const name of ['monthlyExcelService.js','processExcelExportService.js']){
  const source=fs.readFileSync(path.join(__dirname,'../services',name),'utf8');
  assert.match(source,/worker_group_total_hours/);
  assert.match(source,/physicalEvents:/);
  assert.match(source,/report\.machineDeductions = report\.machineAccounting\.deductions/);
  assert.doesNotMatch(source,/report\.deductions = report\.machineAccounting\.deductions/);
  assert.doesNotMatch(source,/buildGiaCongMachineAccounting\(report, lines,/);
 }
});

test('physical and worker deductions greater than gross hours are unknown, not zero',()=>{
 const physical=calculate(8,0,new Map([[1,{machine_time_hours:2,physical_deduction_hours:3}],[2,events.get(2)]]));
 assert.equal(physical.machinePerformance.total_machine_hours,null);
 assert.equal(physical.machinePerformance.maximum_output,null);
 const worker=calculate(2,3,events);
 assert.equal(worker.workerPerformance.actual_worker_hours,null);
 assert.equal(worker.workerPerformance.efficiency_percent,null);
});

test('monthly Excel accounting wrapper forwards report, event map and shared dedup context in correct order',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'../services/monthlyExcelService.js'),'utf8');
 assert.match(source,/const buildGiaCongMachineAccounting = \(report, eventMap, context\) =>/);
 assert.match(source,/buildSharedGiaCongMachineAccounting\(report, eventMap, context\)/);
 assert.match(source,/buildGiaCongMachineAccounting\(report, machineEventMap, machineAccountingContext\)/);
 assert.doesNotMatch(source,/buildGiaCongMachineAccounting = \(report, machineLines, eventMap, context\)/);
});

test('negative GC physical event duration and deduction remain unknown rather than zero KPI',()=>{
 const badHours=calculate(8,0,new Map([[1,{machine_time_hours:-3,physical_deduction_hours:0}],[2,events.get(2)]]));
 assert.equal(badHours.machinePerformance.total_machine_hours,null);
 const badDeduction=calculate(8,0,new Map([[1,{machine_time_hours:8,physical_deduction_hours:-1}],[2,events.get(2)]]));
 assert.equal(badDeduction.machinePerformance.total_machine_hours,null);
});
