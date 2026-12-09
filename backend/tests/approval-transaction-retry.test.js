'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isRetryableDatabaseLockError, runApprovalWithRetry } = require('../services/approvalTransactionRetry');

test('recognizes TiDB lock wait timeout by errno, code and message', () => {
  assert.equal(isRetryableDatabaseLockError({ errno: 1205 }), true);
  assert.equal(isRetryableDatabaseLockError({ code: 'ER_LOCK_WAIT_TIMEOUT' }), true);
  assert.equal(isRetryableDatabaseLockError(new Error('Lock wait timeout exceeded; try restarting transaction')), true);
});

test('recognizes MySQL/TiDB deadlock by errno, code and message', () => {
  assert.equal(isRetryableDatabaseLockError({ errno: 1213 }), true);
  assert.equal(isRetryableDatabaseLockError({ code: 'ER_LOCK_DEADLOCK' }), true);
  assert.equal(isRetryableDatabaseLockError(new Error('Deadlock found when trying to get lock; try restarting transaction')), true);
});

test('retries a deadlocked approval only after failed operation returns and succeeds on next attempt', async () => {
  let attempts = 0;
  const waits = [];
  const recoveries = [];
  const result = await runApprovalWithRetry({
    operation: async () => {
      attempts += 1;
      if (attempts === 1) throw Object.assign(new Error('deadlock'), { errno: 1213, code: 'ER_LOCK_DEADLOCK' });
      return { approved_ids: [501] };
    },
    recoverAlreadyApproved: async () => { recoveries.push(attempts); return null; },
    delays: [0, 5],
    sleep: async (ms) => { waits.push(ms); },
  });

  assert.deepEqual(result, { approved_ids: [501] });
  assert.equal(attempts, 2);
  assert.deepEqual(waits, [5]);
  assert.deepEqual(recoveries, [1]);
});

test('returns already-committed approval after retryable connection outcome without replaying', async () => {
  let attempts = 0;
  const result = await runApprovalWithRetry({
    operation: async () => {
      attempts += 1;
      throw Object.assign(new Error('lock wait timeout'), { errno: 1205 });
    },
    recoverAlreadyApproved: async () => ({ approved_ids: [502], recovered: true }),
    delays: [0, 1],
    sleep: async () => {},
  });

  assert.deepEqual(result, { approved_ids: [502], recovered: true });
  assert.equal(attempts, 1);
});

test('does not retry optimistic version conflicts or other non-lock errors', async () => {
  let attempts = 0;
  let recoveries = 0;
  const conflict = Object.assign(new Error('stale report'), { status: 409, code: 'TEMP_REPORT_VERSION_CONFLICT' });
  await assert.rejects(runApprovalWithRetry({
    operation: async () => { attempts += 1; throw conflict; },
    recoverAlreadyApproved: async () => { recoveries += 1; return null; },
    delays: [0, 1],
    sleep: async () => {},
  }), (error) => error === conflict);
  assert.equal(attempts, 1);
  assert.equal(recoveries, 0);
});

test('returns a public 409 after retryable lock failures are exhausted', async () => {
  let attempts = 0;
  const waits = [];
  await assert.rejects(runApprovalWithRetry({
    operation: async () => { attempts += 1; throw Object.assign(new Error('deadlock'), { errno: 1213 }); },
    recoverAlreadyApproved: async () => null,
    delays: [0, 10, 20],
    sleep: async (ms) => { waits.push(ms); },
  }), (error) => error.status === 409 && error.code === 'APPROVAL_CONCURRENT_CONFLICT' && error.isPublic === true);
  assert.equal(attempts, 3);
  assert.deepEqual(waits, [10, 20]);
});

test('does not classify validation, duplicate or connection-independent errors as retryable', () => {
  assert.equal(isRetryableDatabaseLockError({ status: 409, code: 'TEMP_REPORT_VERSION_CONFLICT' }), false);
  assert.equal(isRetryableDatabaseLockError({ code: 'ER_DUP_ENTRY', errno: 1062 }), false);
  assert.equal(isRetryableDatabaseLockError({ code: 'ECONNRESET' }), false);
});
