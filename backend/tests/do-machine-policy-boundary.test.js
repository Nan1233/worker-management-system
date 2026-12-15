'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getMaxMachinesPerWorker, getProcessMachinePolicy } = require('../domain/processMachinePolicy');

test('DO is limited to one machine in both shared policy lookup paths', () => {
  assert.equal(getMaxMachinesPerWorker('DO'), 1);
  assert.equal(getProcessMachinePolicy(3).maxMachines, 1);
  assert.equal(getProcessMachinePolicy(60001).maxMachines, 1);
});

test('MAI remains multi-machine while DO stays single-machine', () => {
  assert.equal(getMaxMachinesPerWorker('MAI'), 10);
  assert.equal(getProcessMachinePolicy(2).maxMachines, 10);
});
