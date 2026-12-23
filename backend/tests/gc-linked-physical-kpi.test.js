'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateReportPerformance } = require('../services/machinePerformanceService');
const report = {process_code:'GC',operation_mode:'MACHINE',actual_time:4};
const line = {machine_event_id:17,machine_time_hours:2,ok_quantity:20,ng_quantity:0,standard_output:10};
const event = {machine_time_hours:16,physical_deduction_hours:2,physical_ok_quantity:120,physical_ng_quantity:20,standard_output:10};
test('linked GC KPI uses one physical event, >12 hours, and distinct worker time', () => {
  const p=calculateReportPerformance({report,machineLines:[line,line],physicalEvents:new Map([[17,event]])});
  assert.equal(p.machinePerformance.total_machine_hours,14);
  assert.equal(p.machinePerformance.physical_output,140);
  assert.equal(p.machinePerformance.maximum_output,140);
  assert.equal(p.machinePerformance.efficiency_percent,100);
  assert.equal(p.workerPerformance.actual_worker_hours,4);
  assert.equal(p.workerPerformance.earned_standard_hours,4);
});
test('unknown physical deduction yields null KPI, not fabricated zero or worker time', () => {
  const p=calculateReportPerformance({report:{...report,actual_time:0},machineLines:[line],physicalEvents:new Map([[17,{...event,physical_deduction_hours:null}]])});
  assert.equal(p.machinePerformance.total_machine_hours,null);
  assert.equal(p.machinePerformance.efficiency_percent,null);
  assert.equal(p.workerPerformance.actual_worker_hours,null);
});
