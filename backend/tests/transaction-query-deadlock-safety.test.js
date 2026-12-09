'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Evaluate the production retry function with inert imports. Requiring the
// full DB module would create a connection pool and keep this unit-test worker alive.
const sharedSource = fs.readFileSync(path.join(__dirname, '../models/productionTempModelShared.js'), 'utf8');
const sharedModule = { exports: {} };
const fakeRequire = (request) => {
  if (request === '../config/db') return {};
  if (request === '../domain/productionTempIdNormalization') return { normalizeIds: (values) => values };
  throw new Error('Unexpected module in transaction-query test: ' + request);
};
const sharedFactory = vm.runInNewContext(
  '(function(require, module, exports) {\\n' + sharedSource + '\\n})',
  { Promise, WeakMap, setTimeout, console },
);
sharedFactory(fakeRequire, sharedModule, sharedModule.exports);
const _queryWithLockRetry = sharedModule.exports._queryWithLockRetry;

function fakeExecutor(errors) {
  const calls = [];
  return {
    calls,
    query(sql, params, callback) {
      calls.push({ sql, params });
      const next = errors.shift();
      if (next) return callback(next);
      callback(null, { affectedRows: 1 });
    },
  };
}

test('deadlock inside an active transaction is propagated without retrying a statement', async () => {
  const deadlock = Object.assign(new Error('Deadlock found when trying to get lock; try restarting transaction'), {
    errno: 1213,
    code: 'ER_LOCK_DEADLOCK',
  });
  const executor = fakeExecutor([deadlock]);
  executor.__ktcTransactionActive = true;

  await assert.rejects(
    _queryWithLockRetry(executor, 'UPDATE production_reports_temp SET note=? WHERE id=?', ['x', 9]),
    (error) => error === deadlock,
  );
  assert.equal(executor.calls.length, 1);
});

test('lock wait timeout inside an active transaction retries the failed statement', async () => {
  const timeout = Object.assign(new Error('Lock wait timeout exceeded; try restarting transaction'), {
    errno: 1205,
    code: 'ER_LOCK_WAIT_TIMEOUT',
  });
  const executor = fakeExecutor([timeout]);
  executor.__ktcTransactionActive = true;

  const result = await _queryWithLockRetry(executor, 'UPDATE production_reports_temp SET note=? WHERE id=?', ['x', 9]);
  assert.equal(result.affectedRows, 1);
  assert.equal(executor.calls.length, 2);
  assert.equal(executor.__ktcTransactionActive, true);
});

test('deadlock outside a transaction can retry the autocommit statement', async () => {
  const deadlock = Object.assign(new Error('deadlock'), { errno: 1213, code: 'ER_LOCK_DEADLOCK' });
  const executor = fakeExecutor([deadlock]);

  const result = await _queryWithLockRetry(executor, 'UPDATE production_reports_temp SET note=? WHERE id=?', ['x', 9]);
  assert.equal(result.affectedRows, 1);
  assert.equal(executor.calls.length, 2);
});

test('non-lock database errors are not retried', async () => {
  const error = Object.assign(new Error('duplicate key'), { errno: 1062, code: 'ER_DUP_ENTRY' });
  const executor = fakeExecutor([error]);
  executor.__ktcTransactionActive = true;

  await assert.rejects(_queryWithLockRetry(executor, 'INSERT INTO production_reports_temp(id) VALUES(?)', [9]), (actual) => actual === error);
  assert.equal(executor.calls.length, 1);
});
