'use strict';

const { calculateMaiDoMonthlyScore, asNumber } = require('../../shared/productionMetricPrimitives.cjs');
const { normalizeDateKey } = require('../../shared/excelDateKey.cjs');

// GC PRODUCT's approved-report summary derives its untrained worker plan from
// the approved standard and worker net-time snapshots, then applies the
// immutable training snapshot exactly once.
// Keep scoring thresholds shared with the workbook's existing monthly score
// calculation; this does not alter MAI/DO target semantics.
function buildGcMonthlyScoreSummaries(rows) {
  const groups = new Map();
  const seenReportIds = new Set();
  for (const row of rows || []) {
    if (String(row.process_code || '').trim().toUpperCase() !== 'GC'
      || String(row.status || '').trim().toLowerCase() !== 'approved') continue;

    const workerId = Number(row.worker_id);
    const month = normalizeDateKey(row.work_date).slice(0, 7);
    if (!Number.isSafeInteger(workerId) || workerId <= 0 || !/^\d{4}-\d{2}$/.test(month)) continue;

    const reportId = Number(row.id);
    if (Number.isSafeInteger(reportId) && reportId > 0) {
      if (seenReportIds.has(reportId)) continue;
      seenReportIds.add(reportId);
    }
    const key = JSON.stringify([workerId, month]);
    if (!groups.has(key)) {
      groups.set(key, {
        worker_id: workerId,
        worker_code: row.worker_code,
        process_code: 'GC',
        year_month: month,
        rows: [],
      });
    }

    const output = asNumber(row.actual_output)
      ?? ((asNumber(row.tt_ok) !== null || asNumber(row.tt_ng) !== null)
        ? (asNumber(row.tt_ok) ?? 0) + (asNumber(row.tt_ng) ?? 0)
        : asNumber(row.tt));
    const standard = asNumber(row.standard_output);
    const hours = asNumber(row.actual_time ?? row.actual_hours);
    const untrainedPlan = standard !== null && hours !== null && standard >= 0 && hours >= 0
      ? standard * hours
      : null;
    const trainingPercent = asNumber(row.training_percent_snapshot);
    const factor = trainingPercent !== null && trainingPercent >= 0 && trainingPercent <= 100
      ? trainingPercent / 100
      : null;
    const plannedOutput = untrainedPlan !== null && factor !== null
      ? untrainedPlan * factor
      : null;
    groups.get(key).rows.push({ output, plannedOutput });
  }

  return [...groups.values()].map(({ rows: reportRows, ...identity }) => {
    const score = calculateMaiDoMonthlyScore(reportRows);
    return {
      ...identity,
      report_count: reportRows.length,
      actual_output: score.output,
      planned_output: score.plannedOutput,
      percent: score.achievement === null ? null : score.achievement * 100,
      score: score.score,
    };
  });
}

module.exports = { buildGcMonthlyScoreSummaries };
