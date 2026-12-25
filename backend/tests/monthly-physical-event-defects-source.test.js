'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { __test } = require('../services/monthlyExcelService');

test('physical defects read each official event identity only once', async () => {
  let calls = 0;
  const rows = [{ machine_event_id: 8, defect_type_id: 4, responsible_worker_id: 29, quantity: 3 }];
  const read = async (sql, ids) => {
    calls += 1;
    assert.match(sql, /FROM machine_production_event_defects/);
    assert.deepEqual(ids, [8, 9]);
    return rows;
  };
  const result = await __test.loadPhysicalEventDefects([8, 8, 9], read);
  assert.strictEqual(result, rows);
  assert.equal(calls, 1);
});

test('unreferenced events do not call the official defect reader', async () => {
  const result = await __test.loadPhysicalEventDefects([], () => {
    throw new Error('Unexpected database read');
  });
  assert.deepEqual(result, []);
});

test('physical defect reader rejects malformed source instead of inventing empty evidence', async () => {
  await assert.rejects(__test.loadPhysicalEventDefects([31], async () => null), TypeError);
});
