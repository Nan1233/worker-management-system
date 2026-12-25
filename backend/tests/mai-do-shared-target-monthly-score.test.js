'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateMaiDoTarget, calculateMaiDoMonthlyScore } = require('../../shared/productionMetricPrimitives.cjs');
test('MAI/DO target applies training once and preserves missing values', () => {
  assert.deepEqual(calculateMaiDoTarget({hours:3,hourlyStandard:100,factor:0.5,output:75}), {plannedOutput:150,achievement:0.5});
  for (const factor of [null, undefined, -1, 1.1, '0.5']) assert.deepEqual(calculateMaiDoTarget({hours:3,hourlyStandard:100,factor,output:75}), {plannedOutput:null,achievement:null});
  assert.deepEqual(calculateMaiDoTarget({hours:3,hourlyStandard:100,factor:0,output:0}), {plannedOutput:0,achievement:null});
});
test('MAI/DO monthly score uses weighted totals and exact thresholds', () => {
  for (const [output,score] of [[101,30],[100,25],[95,20],[90,15],[85,10],[80,10],[79,0]]) assert.equal(calculateMaiDoMonthlyScore([{output,plannedOutput:100}]).score,score);
  assert.deepEqual(calculateMaiDoMonthlyScore([{output:50,plannedOutput:50},{output:100,plannedOutput:150}]), {output:150,plannedOutput:200,achievement:0.75,score:0});
  assert.deepEqual(calculateMaiDoMonthlyScore([{output:null,plannedOutput:100}]), {output:null,plannedOutput:null,achievement:null,score:null});
  assert.deepEqual(calculateMaiDoMonthlyScore([{output:0,plannedOutput:0}]), {output:0,plannedOutput:0,achievement:null,score:null});
});

const { calculateProductionMetrics } = require('../domain/productionCalculationEngine.cjs');
test('Backend MAI/DO worker plan uses shared target and preserves machine snapshots', () => {
  for (const process_code of ['MAI','DO']) {
    const report = {process_code, actual_time:3,total_time:3,deduction_time:0,standard_output:100,actual_output:75,tt_ok:75,tt_ng:0,training_percent_snapshot:50};
    const settings = {actual_time_formula:'DATABASE_SNAPSHOT',apply_training_percent:1,achievement_formula:'OUTPUT_DIV_PLANNED_OUTPUT'};
    const worker = calculateProductionMetrics(report, settings);
    assert.equal(worker.plannedOutput,150);
    assert.equal(worker.achievement,0.5);
    assert.equal(worker.adjustedOutput,75);
    const machine = {...report,machinePerformance:{machine_count:2,counted_output:200,physical_output:230,maximum_output:400}};
    const explicit = calculateProductionMetrics(machine,settings);
    assert.equal(explicit.plannedOutput,150);
    assert.equal(explicit.achievement,0.5);
    assert.equal(explicit.physicalOutput,230);
    assert.equal(explicit.physicalCapacity,400);
    const snapshot = calculateProductionMetrics(machine,{...settings,achievement_formula:'OUTPUT_PER_HOUR_DIV_STANDARD'});
    assert.equal(snapshot.plannedOutput,400);
    assert.equal(snapshot.adjustedOutput,200);
    assert.equal(snapshot.achievement,0.5);
    assert.equal(calculateProductionMetrics({...report,training_percent_snapshot:null},settings).plannedOutput,null);
    assert.equal(calculateProductionMetrics({...report,standard_output:-100},settings).plannedOutput,null);
  }
});
