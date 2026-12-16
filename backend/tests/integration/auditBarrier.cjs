'use strict';

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');

function metadata(row) {
  return typeof row.metadata_json === 'string' ? JSON.parse(row.metadata_json) : row.metadata_json;
}

// Only a committed generic HTTP audit is an acknowledgement of res.on('finish').
// Semantic report audits and versions remain part of the transaction snapshot.
function createAuditBarrier(readRows, { timeoutMs = 5000, intervalMs = 10,
  now = () => performance.now(), pause = delay } = {}) {
  function matchesRequest(row, expected) {
    return metadata(row)?.request_id === expected.requestId;
  }
  async function rowsFor(expected) {
    assert.ok(expected.requestId, 'HTTP response must carry X-Request-Id');
    return (await readRows(expected.requestId)).filter(row => matchesRequest(row, expected));
  }
  function check(rows, expected) {
    assert.ok(rows.length <= 1, 'Duplicate HTTP audit for ' + expected.requestId);
    if (!rows.length) return false;
    const row = rows[0];
    assert.deepEqual(
      [row.entity_type, row.entity_id == null ? null : String(row.entity_id), row.action, metadata(row)?.status],
      [expected.entityType, expected.entityId == null ? null : String(expected.entityId), expected.action, expected.status],
      'Unexpected HTTP audit for ' + expected.requestId
    );
    return true;
  }
  async function wait(expected) {
    const deadline = now() + timeoutMs;
    for (;;) {
      const rows = await rowsFor(expected);
      if (check(rows, expected)) return rows[0];
      const remaining = deadline - now();
      assert.ok(remaining > 0, 'Missing HTTP audit at deadline: ' + expected.requestId);
      await pause(Math.min(intervalMs, remaining));
    }
  }
  async function assertPresent(expected) {
    assert.ok(check(await rowsFor(expected), expected), 'Missing HTTP audit: ' + expected.requestId);
  }
  async function assertAbsent(expected) {
    assert.deepEqual(await rowsFor(expected), [], 'Rejected mutation wrote HTTP audit: ' + expected.requestId);
  }
  return { wait, assertPresent, assertAbsent };
}

function databaseAuditBarrier(db, options) {
  return createAuditBarrier(async requestId => {
    const [rows] = await db.query(
      "SELECT * FROM activity_logs WHERE JSON_UNQUOTE(JSON_EXTRACT(metadata_json,'$.request_id'))=? ORDER BY id",
      [requestId]
    );
    return rows;
  }, options);
}

module.exports = { createAuditBarrier, databaseAuditBarrier };
