'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const domain = require('../domain/factoryMachineRuleService');
const legacy = require('../services/factoryMachineRuleService');
const policy = require('../utils/workerEditWindowPolicy');

test('legacy factory rule entry point retains the exact domain exports', () => {
  assert.strictEqual(legacy, domain);
  assert.equal(domain.getGcMachineRule('5', { max_workers_per_machine: 4 }).maxWorkers, 1);
  assert.equal(domain.getGcMachineRule('12').outputBasis, 'PRODUCT');
});

test('locked capacity validation enforces one GC worker while retaining per-worker machine limits', async () => {
  const executor = { query(sql, params, callback) {
    const rows = /FROM machines WHERE/.test(sql)
      ? [...new Set(params.filter((value) => typeof value === 'string'))].map((machine_code) => ({ machine_code, max_workers_per_machine: 1 }))
      : [];
    callback(null, rows);
  } };
  const base = { executor, processCode: 'GC', workerId: 17, workDate: '2026-12-03', shift: 'A' };
  const lines = Array.from({ length: 5 }, (_, i) => ({
    machine_code: String(i + 1),
    participation_start_at: '2026-12-03 08:00:00',
    participation_end_at: '2026-12-03 10:00:00'
  }));
  assert.equal((await domain.validateMachineWorkerCapacityLocked({ ...base, machineLines: lines.slice(0, 4) })).valid, true);
  assert.equal((await domain.validateMachineWorkerCapacityLocked({ ...base, machineLines: lines })).valid, false);
  assert.equal((await domain.validateMachineWorkerCapacityLocked({ ...base, processCode: 'MAI', machineLines: lines })).valid, true);
});

test('worker edit policy preserves pending and rejected timestamp selection', () => {
  const created_at = '2026-12-03 01:00:00';
  const updated_at = '2026-12-03 02:00:00';
  assert.deepEqual(policy.getWorkerEditWindowStart({ status: 'pending', created_at, updated_at }),
    { startMs: Date.parse('2026-12-03T01:00:00Z'), value: created_at, fromRejection: false });
  assert.deepEqual(policy.getWorkerEditWindowStart({ status: 'REJECTED', created_at, updated_at }),
    { startMs: Date.parse('2026-12-03T02:00:00Z'), value: updated_at, fromRejection: true });
  assert.ok(Number.isNaN(policy.getWorkerEditWindowStart({ status: 'pending', created_at: 'invalid' }).startMs));
  assert.equal(policy.WORKER_EDIT_TIME_LIMIT_ENABLED, false);
  assert.equal(policy.WORKER_EDIT_WINDOW_MS, 600000);
  assert.deepEqual(policy.WORKER_EDITABLE_STATUSES, ['pending', 'rejected']);
});
