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
