const test = require('node:test');
const assert = require('node:assert/strict');
const { getProcessMachinePolicy } = require('../services/processMachinePolicy');
const { getGcMachineRule } = require('../services/factoryMachineRuleService');

test('machine policies match real KTC factory rules 2026-08-10', () => {
  assert.deepEqual(getProcessMachinePolicy(2), { code: 'MAI', mode: 'MULTI_MACHINE_OPTIONAL', minMachines: 0, maxMachines: 10 });
  assert.equal(getProcessMachinePolicy(60001).mode, 'MULTI_MACHINE_OPTIONAL');
  assert.equal(getProcessMachinePolicy(60003).mode, 'MULTI_MACHINE_REQUIRED');
  assert.equal(getProcessMachinePolicy(1).mode, 'MANUAL_OR_SMART_MACHINE');
  assert.equal(getProcessMachinePolicy(3).mode, 'MULTI_MACHINE_OPTIONAL');
  assert.equal(getProcessMachinePolicy(3).maxMachines, 10, 'Đo may use at most ten machines per report');
  assert.equal(getProcessMachinePolicy(4).maxMachines, 1);
  assert.equal(getProcessMachinePolicy(7).maxMachines, 10);
  assert.equal(getProcessMachinePolicy(8).maxMachines, 10);
  assert.equal(getProcessMachinePolicy(60002).mode, 'MULTI_MACHINE_OPTIONAL');
  assert.equal(getProcessMachinePolicy(60004).mode, 'MANUAL_ONLY');
  assert.equal(getProcessMachinePolicy(60005).mode, 'MANUAL_ONLY');
});

test('GC automatic machine and single-worker rules match factory declaration', () => {
  for (const n of [1,2,10,11,4,3,9,8,25,26,14,17,23,24,16]) {
    assert.equal(getGcMachineRule(String(n)).automatic, true, `machine ${n}`);
  }
  for (const n of [5,6,7,11]) {
    const rule = getGcMachineRule(String(n));
    assert.equal(rule.maxWorkers, 1, `machine ${n}`);
    assert.equal(rule.outputBasis, 'MACHINE', `machine ${n}`);
  }
  assert.equal(getGcMachineRule('12').maxWorkers, 1);
  assert.equal(getGcMachineRule('12').outputBasis, 'PRODUCT');
});

test('legacy service entry point re-exports the same domain machine policy', () => {
  const domain = require('../domain/processMachinePolicy');
  const legacy = require('../services/processMachinePolicy');
  assert.strictEqual(legacy, domain);
  assert.strictEqual(getProcessMachinePolicy, domain.getProcessMachinePolicy);
});
