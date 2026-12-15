'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { getProcessMachinePolicy, getMaxMachinesPerWorker } = require('../domain/processMachinePolicy');
const { validateFactoryMachineRules } = require('../domain/factoryMachineRuleService');

for (const [code, id] of [['CAN', 8], ['EP', 7]]) {
  test(`${code} enforces the approved one-machine-per-report limit in policy and API validator`, async () => {
    const policy = getProcessMachinePolicy(id);
    assert.equal(policy.maxMachines, 1);
    assert.equal(getMaxMachinesPerWorker(code), 1);

    const result = await validateFactoryMachineRules({
      processCode: code,
      processId: id,
      machineLines: [{ machine_code: 'M1' }, { machine_code: 'M2' }],
    });
    assert.equal(result.valid, false);
    assert.ok(result.errors.machine_lines);
  });
}

test('CAN and EP form configuration enforces one machine while MAI keeps its 10-line limit', () => {
  const source = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../../frontend/src/pages/worker/processMachineLines.ts'), 'utf8');
  assert.match(source, /EP:\s*1,\s*CAN:\s*1,\s*MAI:\s*10/);
});
