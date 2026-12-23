'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getActorProcessIds, validateProcessAssignment, replaceProcessAssignments } =
  require('../services/userProcessAssignmentService');
const { normalizeOperationType, normalizeOperationMode } =
  require('../utils/productionOperationNormalization');
const controllerUtils = require('../controllers/productionTempControllerUtils');
const { exportGiaCongExcel } = require('../controllers/reportExportController');

function fakeConnection(results = []) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      return [results.shift() || []];
    },
  };
}

test('normalization aliases and controller compatibility remain unchanged', () => {
  assert.equal(controllerUtils.normalizeOperationType, normalizeOperationType);
  assert.equal(controllerUtils.normalizeOperationMode, normalizeOperationMode);
  for (const [input, expected] of [[' cắt ', 'CUT'], ['CAT', 'CUT'], ['lồng', 'NEST'], ['NESTING', 'NEST'], [null, null], ['invalid', null]]) {
    assert.equal(normalizeOperationType(input), expected);
  }
  for (const [input, expected] of [['tay', 'MANUAL'], [' máy ', 'MACHINE'], ['MAY', 'MACHINE'], [null, null], ['invalid', null]]) {
    assert.equal(normalizeOperationMode(input), expected);
  }
});

test('admin scope bypass does not perform manager lookup', async () => {
  const connection = fakeConnection([[{ id: 1 }]]);
  assert.equal(await getActorProcessIds(connection, { role: 'admin' }), null);
  await validateProcessAssignment(connection, { role: 'admin' }, [1]);
  assert.equal(connection.calls.length, 1);
});

test('manager can assign only active processes within scope', async () => {
  const allowed = fakeConnection([[{ id: 1 }], [{ process_id: '1' }]]);
  await validateProcessAssignment(allowed, { role: 'manager', id: 20 }, [1]);
  assert.deepEqual(allowed.calls.map(call => call.params), [[1], [20]]);
  const denied = fakeConnection([[{ id: 2 }], [{ process_id: 1 }]]);
  await assert.rejects(validateProcessAssignment(denied, { role: 'manager', id: 20 }, [2]), { status: 403 });
  const inactive = fakeConnection([[]]);
  await assert.rejects(validateProcessAssignment(inactive, { role: 'admin' }, [1]), { status: 400 });
  assert.equal(inactive.calls.length, 1);
});

test('empty assignment respects required flag without issuing queries', async () => {
  const connection = fakeConnection();
  await assert.rejects(validateProcessAssignment(connection, { role: 'admin' }, []), { status: 400 });
  await validateProcessAssignment(connection, { role: 'admin' }, [], false);
  assert.equal(connection.calls.length, 0);
});

test('assignment replacement retains existing worker and manager SQL contracts', async () => {
  const worker = fakeConnection();
  await replaceProcessAssignments(worker, 'worker', 10, 30, [1, 2]);
  assert.deepEqual(worker.calls, [
    { sql: 'DELETE FROM worker_processes WHERE worker_id=?', params: [30] },
    { sql: 'INSERT INTO worker_processes (worker_id,process_id) VALUES (?,?),(?,?)', params: [30, 1, 30, 2] },
  ]);
  const manager = fakeConnection();
  await replaceProcessAssignments(manager, 'manager', 10, null, [1]);
  assert.deepEqual(manager.calls, [
    { sql: 'DELETE FROM manager_processes WHERE manager_id=?', params: [10] },
    { sql: 'INSERT INTO manager_processes (manager_id,process_id) VALUES (?,?)', params: [10, 1] },
  ]);
  const empty = fakeConnection();
  await replaceProcessAssignments(empty, 'lead', 10, null, []);
  assert.equal(empty.calls.length, 1);
});

test('legacy Excel handler retains its disabled response without bootstrapping application', async () => {
  let status;
  let body;
  const res = {
    status(value) { status = value; return this; },
    json(value) { body = value; return this; },
  };
  await exportGiaCongExcel({}, res);
  assert.equal(status, 503);
  assert.equal(body.success, false);
  assert.equal(body.code, 'DESKTOP_EXCEL_REQUIRED');
});
