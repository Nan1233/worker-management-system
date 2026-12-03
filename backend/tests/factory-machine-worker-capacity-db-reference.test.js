'use strict';
// Approved policy: no per-machine headcount query, including for legacy master capacity.
const test = require('node:test');
const assert = require('node:assert/strict');

function loadWithFakeDb(queryResults) {
  const dbPath = require.resolve('../config/db');
  const servicePath = require.resolve('../services/factoryMachineRuleService');

  let callIndex = 0;
  const calls = [];
  const fakeDb = {
    promise() {
      return {
        query: async (sql, params) => {
          calls.push({ sql, params });
          const result = queryResults[callIndex] ?? [];
          callIndex += 1;
          return [result];
        },
      };
    },
  };

  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };
  delete require.cache[servicePath];
  const service = require(servicePath);
  return { service, calls };
}

test('validateMachineWorkerCapacity succeeds without obsolete headcount queries', async () => {
  const { service, calls } = loadWithFakeDb([
    // 1st call: loadMachineRows -> the active machine row for GC machine "5"
    [{ id: 10, process_id: 1, machine_code: '5', is_automatic: 0, max_workers_per_machine: 2, output_basis: 'PRODUCT' }],
    // 2nd call: the per-machine worker-usage lookup that previously crashed
    [],
  ]);

  const result = await service.validateMachineWorkerCapacity({
    processCode: 'GC',
    processId: 1,
    machineLines: [{ machine_code: '5' }],
    workerId: 42,
    workDate: '2026-10-09',
    shift: 'A',
  });

  assert.equal(result.valid, true, JSON.stringify(result.errors));
  assert.equal(calls.length, 0, 'headcount checks must not access the database');
});

test('validateMachineWorkerCapacity ignores legacy DO headcount cap', async () => {
  const { service } = loadWithFakeDb([
    [{ id: 10, process_id: 3, machine_code: 'D1', is_automatic: 0, max_workers_per_machine: 1, output_basis: 'PRODUCT' }],
    [{ worker_id: 7, machine_code: 'D1' }],
  ]);

  const result = await service.validateMachineWorkerCapacity({
    processCode: 'DO',
    processId: 3,
    machineLines: [{ machine_code: 'D1' }],
    workerId: 42,
    workDate: '2026-10-09',
    shift: 'A',
  });

  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, {});
});


test('GC manual machine C13 allows shared reporting while remaining non-automatic and product-based', () => {
  const { service } = loadWithFakeDb([]);
  const rule = service.getProcessMachineRule('GC', 'C13', {
    is_automatic: 0,
    max_workers_per_machine: 1,
    output_basis: 'PRODUCT',
  });

  assert.equal(rule.automatic, false);
  assert.equal(rule.maxWorkersPerMachine, 4);
  assert.equal(rule.outputBasis, 'PRODUCT');
});


test('GC lồng machine ML12 allows shared reporting despite a legacy DB capacity of one', () => {
  const { service } = loadWithFakeDb([]);
  const rule = service.getProcessMachineRule('GC', 'ML12', {
    is_automatic: 0,
    max_workers_per_machine: 1,
    output_basis: 'PRODUCT',
  });

  assert.equal(rule.maxWorkersPerMachine, 4);
  assert.equal(rule.automatic, false);
  assert.equal(rule.outputBasis, 'PRODUCT');
});
