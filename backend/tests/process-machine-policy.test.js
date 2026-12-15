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
  assert.equal(getProcessMachinePolicy(3).maxMachines, 1, 'Đo is limited to one machine per report');
  assert.equal(getProcessMachinePolicy(60001).maxMachines, 1, 'legacy Đo ID has the same one-machine limit');
  assert.equal(getProcessMachinePolicy(4).maxMachines, 1);
  assert.equal(getProcessMachinePolicy(7).maxMachines, 1);
  assert.equal(getProcessMachinePolicy(8).maxMachines, 1);
  assert.equal(getProcessMachinePolicy(60002).mode, 'MULTI_MACHINE_REQUIRED');
  assert.equal(getProcessMachinePolicy(60002).maxMachines, 1, 'legacy CAN ID has the same one-machine limit');
  assert.equal(getProcessMachinePolicy(60003).maxMachines, 1, 'legacy EP ID has the same one-machine limit');
  assert.equal(getProcessMachinePolicy(60004).mode, 'MANUAL_ONLY');
  assert.equal(getProcessMachinePolicy(60005).mode, 'MANUAL_ONLY');
});

test('GC automation, worker capacity and output basis come from separate master-data fields', () => {
  for (const n of [1,2,10,11,4,3,9,8,25,26,14,17,23,24,16]) {
    assert.equal(getGcMachineRule(String(n)).automatic, true, `machine ${n}`);
  }
  const configuredMachines = [
    { code: '5', row: { is_automatic: 0, max_workers_per_machine: 2, output_basis: 'MACHINE' } },
    { code: '6', row: { is_automatic: 0, max_workers_per_machine: 1, output_basis: 'MACHINE' } },
    { code: '7', row: { is_automatic: 0, max_workers_per_machine: 1, output_basis: 'MACHINE' } },
    { code: '11', row: { is_automatic: 1, max_workers_per_machine: 1, output_basis: 'MACHINE' } },
  ];
  for (const { code, row } of configuredMachines) {
    const rule = getGcMachineRule(code, row);
    assert.equal(rule.maxWorkers, row.max_workers_per_machine, `machine ${code} capacity`);
    assert.equal(rule.outputBasis, row.output_basis, `machine ${code} output basis`);
    assert.equal(rule.automatic, row.is_automatic === 1, `machine ${code} automation`);
  }
  assert.equal(getGcMachineRule('5', { is_automatic: 1, max_workers_per_machine: 1 }).maxWorkers, 1,
    'automatic flag alone does not make a machine shared');
  assert.equal(getGcMachineRule('12').maxWorkers, 1);
  assert.equal(getGcMachineRule('12').outputBasis, 'PRODUCT');
});

test('legacy service entry point re-exports the same domain machine policy', () => {
  const domain = require('../domain/processMachinePolicy');
  const legacy = require('../services/processMachinePolicy');
  assert.strictEqual(legacy, domain);
  assert.strictEqual(getProcessMachinePolicy, domain.getProcessMachinePolicy);
});
