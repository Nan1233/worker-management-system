'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGcMonthlyScoreSummaries } = require('../services/gcMonthlyScoreSummary');

const base = {
  worker_id: 9001,
  worker_code: 'SYNTHETIC',
  process_code: 'GC',
  status: 'approved',
  work_date: '2026-12-09',
  standard_output: 100,
  actual_time: 4,
  training_percent_snapshot: 50,
  actual_output: 200,
  tt_ok: 185,
  tt_ng: 15,
};

test('GC PRODUCT monthly summary matches workbook golden case: 200/200 gives 100% and 25 points', () => {
  const [summary] = buildGcMonthlyScoreSummaries([base]);
  assert.equal(summary.planned_output, 200);
  assert.equal(summary.actual_output, 200);
  assert.equal(summary.percent, 100);
  assert.equal(summary.score, 25);
});

test('KQD remains part of the actual NG/TT total and is not removed from credited output', () => {
  const [summary] = buildGcMonthlyScoreSummaries([{ ...base, actual_output: null, kqd_tuot: 5 }]);
  assert.equal(summary.actual_output, 200);
  assert.equal(summary.percent, 100);
  assert.equal(summary.score, 25);
});

test('GC monthly score aggregates TT and training-adjusted KH before calculating the ratio', () => {
  const [summary] = buildGcMonthlyScoreSummaries([
    { ...base, actual_output: 100, actual_time: 2 },
    { ...base, work_date: '2026-12-20', actual_output: 100, actual_time: 2 },
    { ...base, work_date: '2026-11-30', actual_output: 900 },
    { ...base, status: 'pending', actual_output: 999 },
  ]);
  assert.equal(summary.report_count, 2);
  assert.equal(summary.actual_output, 200);
  assert.equal(summary.planned_output, 200);
  assert.equal(summary.percent, 100);
  assert.equal(summary.score, 25);
});

test('missing training snapshot or untrained plan basis leaves the score unavailable', () => {
  for (const changes of [{ training_percent_snapshot: null }, { standard_output: null }, { actual_time: null }]) {
    const [summary] = buildGcMonthlyScoreSummaries([{ ...base, ...changes }]);
    assert.equal(summary.percent, null);
    assert.equal(summary.score, null);
  }
});

test('zero adjusted plan has no achievement or points; other processes are excluded', () => {
  const summary = buildGcMonthlyScoreSummaries([
    { ...base, training_percent_snapshot: 0 },
    { ...base, process_code: 'MAI' },
  ]);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].planned_output, 0);
  assert.equal(summary[0].percent, null);
  assert.equal(summary[0].score, null);
});

test('manager approved report monthly response exposes the GC score summary', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../controllers/managerApprovedReportsController.js'), 'utf8');
  assert.match(source, /buildGcMonthlyScoreSummaries/);
  assert.match(source, /gc_monthly_summary:/);
});

test('GC score follows every workbook achievement threshold boundary', () => {
  const cases = [
    [0.79, 0], [0.8, 10], [0.85, 10], [0.851, 15],
    [0.9, 15], [0.901, 20], [0.95, 20], [0.951, 25],
    [1, 25], [1.01, 30],
  ];
  for (const [achievement, expected] of cases) {
    const [summary] = buildGcMonthlyScoreSummaries([{
      ...base,
      standard_output: 100,
      actual_time: 100,
      training_percent_snapshot: 100,
      actual_output: 10000 * achievement,
    }]);
    assert.equal(summary.score, expected, `${achievement * 100}%`);
  }
});

test('GC monthly counts unique approved report IDs while retaining separate runs',()=>{
 const r={...base,id:101};
 const [summary]=buildGcMonthlyScoreSummaries([r,{...r},{...r,id:102,status:'deleted'},{...r,id:103}]);
 assert.deepEqual([summary.report_count,summary.actual_output,summary.planned_output,summary.percent,summary.score],[2,400,400,100,25]);
});
