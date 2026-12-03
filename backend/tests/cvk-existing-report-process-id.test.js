'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { findExistingCvkReport } = require('../models/productionCvkLookupModel');

const input = { workerId: 5, workDate: '2026-10-01', shift: 'DAY', workType: 'VỆ SINH' };

test('CVK duplicate pre-check covers the real (30002) and legacy (60006) process ids', async () => {
  const queries = [];
  const result = await findExistingCvkReport(input, async (sql, params) => {
    queries.push({ sql, params });
    return [[]];
  });
  assert.equal(result, null);
  assert.equal(queries.length, 2);
  assert.match(queries[0].sql, /FROM production_reports_temp\b/);
  assert.match(queries[1].sql, /FROM production_reports\b/);
  for (const q of queries) {
    assert.match(q.sql, /process_id IN \(30002, 60006\)/);
    assert.doesNotMatch(q.sql, /process_id=60006/);
    assert.deepEqual(q.params, [5, '2026-10-01', 'DAY', 'VỆ SINH']);
  }
});

test('CVK prefers an existing pending report and skips approved lookup', async () => {
  const row = { id: 7, report_type: 'temp' };
  let calls = 0;
  assert.equal(await findExistingCvkReport(input, async () => {
    calls++;
    return [[row]];
  }), row);
  assert.equal(calls, 1);
});

test('CVK falls back to approved report when no pending report exists', async () => {
  const row = { id: 8, report_type: 'approved' };
  let calls = 0;
  assert.equal(await findExistingCvkReport(input, async () => ++calls === 1 ? [[]] : [[row]]), row);
  assert.equal(calls, 2);
});
