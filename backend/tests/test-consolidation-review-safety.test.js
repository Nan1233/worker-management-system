'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { withApprovedReportTransaction } = require('../services/approvedReportTransaction');
test('already-approved recovery is scoped to reviewer and approved parent', async () => {
  const source = fs.readFileSync(require.resolve('../models/productionTempReviewModel'), 'utf8');
  const start = source.indexOf('async function findAlreadyApproved(');
  const end = source.indexOf('\nreturn {', start);
  assert.ok(start >= 0 && end > start);
  const calls = [];
  const ctx = { executor: { query: async (...args) => { calls.push(args); return [[]]; } } };
  vm.runInNewContext(source.slice(start, end), ctx);
  await ctx.findAlreadyApproved([31, 32], 9, false);
  assert.match(calls[0][0], /manager_processes mp WHERE mp.manager_id=\? AND mp.process_id=a.process_id/);
  assert.match(calls[0][0], /t.status='approved' AND t.process_id=a.process_id/);
  assert.match(calls[0][0], /a.status='approved'/);
  assert.deepEqual(Array.from(calls[0][1]), [31, 32, 9]);
  await ctx.findAlreadyApproved([31], 9, true);
  assert.doesNotMatch(calls[1][0], /manager_processes/);
  assert.deepEqual(Array.from(calls[1][1]), [31]);
  await ctx.findAlreadyApproved([31], 9, 'true');
  assert.match(calls[2][0], /manager_processes/);
});
function fixture({ commitFail = false, rollbackFail = false } = {}) {
  const calls = [];
  const connection = {
    async beginTransaction() { calls.push('begin'); },
    async commit() { calls.push('commit'); if (commitFail) throw Error('commit response lost'); },
    async rollback() { calls.push('rollback'); if (rollbackFail) throw Error('rollback failed'); },
    async destroy() { calls.push('destroy'); },
    async release() { calls.push('release'); }
  };
  return { calls, db: { promise: () => ({ getConnection: async () => connection }) } };
}
test('successful mutation commits and releases', async () => {
  const f = fixture();
  assert.equal(await withApprovedReportTransaction(f.db, 1, async () => 42), 42);
  assert.deepEqual(f.calls, ['begin', 'commit', 'release']);
});
test('commit response loss is marked uncertain and pooled connection discarded', async () => {
  const f = fixture({ commitFail: true });
  await assert.rejects(withApprovedReportTransaction(f.db, 1, async () => 42), e => e.commitOutcomeUnknown === true);
  assert.deepEqual(f.calls, ['begin', 'commit', 'rollback', 'destroy']);
});
test('failed rollback discards connection and preserves original error', async () => {
  const f = fixture({ rollbackFail: true });
  const failure = Error('write failed');
  await assert.rejects(withApprovedReportTransaction(f.db, 1, async () => { throw failure; }), e => e === failure && e.rollbackFailed === true);
  assert.deepEqual(f.calls, ['begin', 'rollback', 'destroy']);
});
