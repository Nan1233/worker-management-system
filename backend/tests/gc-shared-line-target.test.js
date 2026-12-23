'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateGcMachineLineTarget } = require('../../shared/productionMetricPrimitives.cjs');

test('GC MACHINE rounds each participation line before summing', () => {
  assert.equal(calculateGcMachineLineTarget(101, 0.5, 1), 51);
  assert.equal(2 * calculateGcMachineLineTarget(101, 0.5, 1), 102);
});
test('GC MACHINE applies resolved training once to net participation hours', () => {
  assert.equal(calculateGcMachineLineTarget(6000, 1.5, 0.9), 8100);
  assert.equal(calculateGcMachineLineTarget(6000, 1.5, 0), 0);
  assert.equal(calculateGcMachineLineTarget(6000, 0, 1), 0);
});
