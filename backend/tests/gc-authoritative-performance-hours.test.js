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
