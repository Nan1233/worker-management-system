'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { participantRows } = require('../services/machineProductionEventService');

function fixtureExecutor({ temp = [], approved = [] } = {}) {
  const calls = [];
  class PromiseExecutor {
    query(sql, params) {
      calls.push({ sql, params });
      assert.match(sql, /production_temp_machine_lines[\\s\\S]*r\\.status IN \\('pending','need_fix'\\)/);
      assert.match(sql, /production_report_machine_lines[\\s\\S]*r\\.status='approved'/);
      assert.deepEqual(params, [701, 701]);

      // Model the row visibility guaranteed by the SQL predicates. The fixture
      // intentionally includes every lifecycle state to catch a missing filter.
      const visibleTemp = temp.filter(row => ['pending', 'need_fix'].includes(row.report_status))
        .map(row => ({ ...row, source: 'temp' }));
      const visibleApproved = approved.filter(row => row.report_status === 'approved')
        .map(row => ({ ...row, source: 'approved' }));
      return Promise.resolve([[...visibleTemp, ...visibleApproved]]);
    }
  }
  return { executor: new PromiseExecutor(), calls };
}

const row = (source, machine_line_id, report_id, worker_id, report_status) => ({
  source, machine_line_id, report_id, worker_id, report_status,
  process_id: 1, work_date: '2026-12-09', shift: 'A',
  machine_id: 5, machine_code: '5', product_code: 'PX',
  credited_output: 10, participation_time_hours: 2
});

test('participantRows counts pending and need-fix temp reports, but excludes approved/rejected/deleted temp rows', async () => {
  const { executor, calls } = fixtureExecutor({
    temp: [
      row('temp', 1, 101, 11, 'pending'),
      row('temp', 2, 102, 12, 'need_fix'),
      row('temp', 3, 103, 13, 'approved'),
      row('temp', 4, 104, 14, 'rejected'),
      row('temp', 5, 105, 15, 'deleted')
    ],
    approved: [
      row('approved', 6, 106, 16, 'approved'),
      row('approved', 7, 107, 17, 'rejected')
    ]
  });

  const result = await participantRows(executor, 701);
  assert.deepEqual(result.map(item => [item.source, item.report_id, item.worker_id]), [
    ['temp', 101, 11],
    ['temp', 102, 12],
    ['approved', 106, 16]
  ]);
  assert.equal(calls.length, 1);
});

test('approval source handoff does not count the approved temp row and approved row twice', async () => {
  const { executor } = fixtureExecutor({
    temp: [
      row('temp', 20, 120, 21, 'approved'),
      row('temp', 21, 121, 22, 'pending')
    ],
    approved: [
      row('approved', 30, 1200, 21, 'approved')
    ]
  });

  const result = await participantRows(executor, 701);
  assert.deepEqual(result.map(item => [item.source, item.worker_id]), [
    ['temp', 22],
    ['approved', 21]
  ]);
  assert.equal(new Set(result.map(item => Number(item.worker_id))).size, 2);
});

test('multiple machine lines for one worker remain visible while participant identity is distinct', async () => {
  const { executor } = fixtureExecutor({
    temp: [
      row('temp', 40, 140, 31, 'pending'),
      row('temp', 41, 140, 31, 'pending'),
      row('temp', 42, 141, 32, 'need_fix')
    ]
  });

  const result = await participantRows(executor, 701);
  assert.deepEqual(result.map(item => item.machine_line_id), [40, 41, 42]);
  assert.deepEqual([...new Set(result.map(item => Number(item.worker_id)))], [31, 32]);
});
