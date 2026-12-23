'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePhysicalDeduction, assertPhysicalDeductionColumn, updatePhysicalDeduction } = require('../services/gcPhysicalDeduction');
test('physical hours above 12 are valid and independent of worker credit', () => {
  assert.equal(validatePhysicalDeduction(16, 13), 13);
  assert.equal(validatePhysicalDeduction('15.2500', '1.2500'), 1.25);
  assert.equal(validatePhysicalDeduction(16, null), null);
  assert.equal(validatePhysicalDeduction(16, 0), 0);
  for (const value of ['', true, -1, 17, 1.12345, Infinity, undefined]) assert.throws(() => validatePhysicalDeduction(16, value));
});
test('explicit write requires the additive column; no DDL or write on missing schema', async () => {
  const calls = [];
  const connection = { query: async (sql, params) => { calls.push([sql, params]); return [[]]; } };
  await assert.rejects(assertPhysicalDeductionColumn(connection), { code: 'GC_PHYSICAL_DEDUCTION_SCHEMA_REQUIRED' });
  assert.equal(calls.length, 1);
  assert.match(calls[0][0], /^SELECT/);
});
test('physical deduction write is scoped to one event and GC', async () => {
  const calls = [];
  await updatePhysicalDeduction({query: async (...args) => calls.push(args)}, 42, 0);
  assert.match(calls[0][0], /WHERE id=\? AND process_id=1/);
  assert.deepEqual(calls[0][1], [0, 42]);
});
