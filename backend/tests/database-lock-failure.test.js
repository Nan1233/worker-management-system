'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyDatabaseLockFailure } = require('../utils/databaseLockFailure');

test('deadlock is surfaced as a retryable service-unavailable conflict', () => {
  for (const error of [
    { errno: 1213 },
    { code: 'ER_LOCK_DEADLOCK' },
    new Error('Deadlock found when trying to get lock; try restarting transaction'),
  ]) {
    const result = classifyDatabaseLockFailure(error);
    assert.equal(result.code, 'DB_TRANSACTION_DEADLOCK');
    assert.match(result.message, /Giao dịch bị hủy/);
  }
});

test('lock wait timeout is surfaced separately from validation failures', () => {
  for (const error of [
    { errno: 1205 },
    { code: 'ER_LOCK_WAIT_TIMEOUT' },
    new Error('Lock wait timeout exceeded; try restarting transaction'),
  ]) {
    const result = classifyDatabaseLockFailure(error);
    assert.equal(result.code, 'DB_LOCK_WAIT_TIMEOUT');
    assert.match(result.message, /Giao dịch đã được hủy/);
  }
});

test('ordinary conflict, validation and duplicate errors are not reclassified', () => {
  assert.equal(classifyDatabaseLockFailure({ status: 409, code: 'TEMP_REPORT_VERSION_CONFLICT' }), null);
  assert.equal(classifyDatabaseLockFailure({ errno: 1062, code: 'ER_DUP_ENTRY' }), null);
  assert.equal(classifyDatabaseLockFailure({ status: 422, code: 'REPORT_VALIDATION_FAILED' }), null);
});

test('temp edit and rejection controllers expose database lock contention as HTTP 503', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.resolve(__dirname, '..');
  const editController = fs.readFileSync(path.join(root, 'controllers/productionTempManagementController.js'), 'utf8');
  const rejectController = fs.readFileSync(path.join(root, 'controllers/productionTempController.js'), 'utf8');

  assert.match(editController, /classifyDatabaseLockFailure\(error\)[\s\S]*?res\.status\(503\)/);
  assert.match(rejectController, /classifyDatabaseLockFailure\(error\)[\s\S]*?res\.status\(503\)/);
});
