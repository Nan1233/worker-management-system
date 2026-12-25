'use strict';

const { calculateMaiDoMonthlyScore, calculateGcMachineLineTarget, asNumber } = require('../../shared/productionMetricPrimitives.cjs');
const { normalizeDateKey } = require('../../shared/excelDateKey.cjs');
const { buildGiaCongMachineAccounting } = require('./giaCongMachineAccounting');

// GC PRODUCT's approved-report summary derives its untrained worker plan from
// the approved standard and worker net-time snapshots, then applies the
// immutable training snapshot exactly once.
// Keep scoring thresholds shared with the workbook's existing monthly score
// calculation; this does not alter MAI/DO target semantics.
function sumNullable(values) {
  const numbers = values.map((value) => asNumber(value));
  if (!numbers.length || numbers.some((value) => value === null)) return null;
  const total = numbers.reduce((sum, value) => sum + value, 0);
  return Number.isFinite(total) ? total : null;
}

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
      ?? ((asNumber(row.tt_ok) !== null && asNumber(row.tt_ng) !== null)
        ? asNumber(row.tt_ok) + asNumber(row.tt_ng)
        : asNumber(row.tt));
    const standard = asNumber(row.standard_output);
    const hours = asNumber(row.actual_time ?? row.actual_hours);
    const workerHours = asNumber(Object.prototype.hasOwnProperty.call(row, 'worker_participation_hours')
      ? row.worker_participation_hours
      : row.actual_time ?? row.actual_hours);
    const workerDeductionHours = asNumber(Object.prototype.hasOwnProperty.call(row, 'worker_deduction_snapshot')
      ? row.worker_deduction_snapshot
      : row.deduction_time);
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
    // A zeroed MACHINE parent is not evidence of zero credited production.
    // Keep nonzero historical snapshots; never infer worker credit from physical events.
    const zeroedMachineParent = String(row.operation_mode || '').trim().toUpperCase() === 'MACHINE'
      && hours === 0 && output === 0;
    const lines = Array.isArray(row.machineLines) ? row.machineLines : [];
    // Linked physical-event output is shared; do not credit it to each worker.
    const linkedPhysicalOutput = lines.some(line => Number(line.machine_event_id) > 0);
    const lineOutput = zeroedMachineParent
      ? (linkedPhysicalOutput || !lines.length ? null : sumNullable(lines.map(line => {
        const ok = asNumber(line.ok_quantity);
        const ng = asNumber(line.ng_quantity);
        return Number.isSafeInteger(ok) && Number.isSafeInteger(ng) && ok >= 0 && ng >= 0
          && Number.isSafeInteger(ok + ng) ? ok + ng : null;
      }))) : output;
    // Only derive a plan when each line has explicit, valid productivity inputs.
    // Detailed deductions require separate resolution; do not guess their net time.
    // A linked physical event is not an allocation of production or plan to
    // each worker. Keep both unknown until worker-specific credit is stored.
    const linePlan = zeroedMachineParent && (linkedPhysicalOutput || !lines.length) ? null
      : zeroedMachineParent ? sumNullable(lines.map(line => {
      const savedRun = asNumber(line.actual_time_hours);
      const rateSnapshot = asNumber(line.standard_output);
      if (line.actual_time_hours != null) {
        const grossSnapshot = asNumber(line.machine_time_hours);
        return savedRun !== null && savedRun >= 0 && grossSnapshot !== null && savedRun <= grossSnapshot && rateSnapshot !== null && rateSnapshot >= 0 && factor !== null
          ? calculateGcMachineLineTarget(rateSnapshot, savedRun, factor) : null;
      }
      const gross = asNumber(line.machine_time_hours);
      const deduction = asNumber(line.deduction_time_hours);
      const adjustment = asNumber(line.adjustment_minutes);
      const rate = asNumber(line.standard_output);
      const readDetails = value => {
        if (value == null || value === '') return [];
        try { const parsed = typeof value === 'string' ? JSON.parse(value) : value;
          return Array.isArray(parsed) ? parsed : null;
        } catch (_) { return null; }
      };
      const direct = readDetails(line.deductions);
      // Only parse the persisted fallback when the direct detail array is empty.
      // An unused malformed fallback must not invalidate valid authoritative details.
      const stored = direct && direct.length ? [] : readDetails(line.deductions_json);
      if (!direct || !stored || factor === null || gross === null || rate === null
        || gross < 0 || rate < 0 || (deduction !== null && deduction < 0) || (adjustment !== null && adjustment < 0)) return null;
      // Parent deductions represent worker credit, never machine physical time.
      const details = direct.length ? direct : stored;
      const detailHours = details.length ? sumNullable(details.map(item => {
        const hours = asNumber(item?.hours);
        return hours !== null && hours >= 0 ? hours : null;
      })) : 0;
      if (detailHours === null || (detailHours === 0 && deduction === null && adjustment === null)) return null;
      // Physical line plans must not inherit the parent's worker deduction.
      // The two snapshots represent different accounting dimensions.
      // The three fields are alternate representations of physical deductions.
      // Use the largest recorded basis, as in the canonical machine accounting.
      const deducted = Math.max(detailHours, deduction ?? 0, (adjustment ?? 0) / 60);
      if (deducted > gross) return null;
      return calculateGcMachineLineTarget(rate, gross - deducted, factor);
    })) : plannedOutput;
    groups.get(key).rows.push({ output: lineOutput, plannedOutput: linePlan, workerHours, workerDeductionHours, workerGroupId: row.monthly_worker_group_id });
  }

  return [...groups.values()].map(({ rows: reportRows, ...identity }) => {
    const score = calculateMaiDoMonthlyScore(reportRows);
    // Repeated reports from one worker group share one attendance snapshot.
    // Conflicting snapshots for the same group cannot be resolved by choosing
    // whichever report happens to appear first in the query result.
    const attendanceByGroup = new Map();
    const attendanceRows = [];
    let conflictingAttendance = false;
    for (const row of reportRows) {
      if (row.workerGroupId == null) {
        attendanceRows.push(row);
        continue;
      }
      const id = String(row.workerGroupId);
      const prior = attendanceByGroup.get(id);
      if (prior) {
        if (prior.workerHours !== row.workerHours
          || prior.workerDeductionHours !== row.workerDeductionHours) conflictingAttendance = true;
        continue;
      }
      attendanceByGroup.set(id, row);
      attendanceRows.push(row);
    }
    return {
      ...identity,
      report_count: reportRows.length,
      // Independent saved facts remain available even when the other side
      // of the ratio is unknown. The shared score helper still fails closed.
      actual_output: sumNullable(reportRows.map(row => row.output !== null && row.output >= 0 ? row.output : null)),
      planned_output: sumNullable(reportRows.map(row => row.plannedOutput !== null && row.plannedOutput >= 0 ? row.plannedOutput : null)),
      percent: score.achievement === null ? null : score.achievement * 100,
      score: score.score,
      worker_hours: conflictingAttendance ? null : sumNullable(attendanceRows.map((row) => row.workerHours)),
      worker_deduction_hours: conflictingAttendance ? null : sumNullable(attendanceRows.map((row) => row.workerDeductionHours)),
    };
  });
}

function buildGcMachineMonthlySummaries(rows, physicalEventsById = new Map()) {
  const months = new Map();
  const contexts = new Map();
  const seenReportIds = new Set();

  for (const row of rows || []) {
    if (String(row.process_code || '').trim().toUpperCase() !== 'GC'
      || String(row.status || '').trim().toLowerCase() !== 'approved'
      || String(row.operation_mode || '').trim().toUpperCase() !== 'MACHINE') continue;

    const month = normalizeDateKey(row.work_date).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const reportId = Number(row.id);
    if (Number.isSafeInteger(reportId) && reportId > 0) {
      if (seenReportIds.has(reportId)) continue;
      seenReportIds.add(reportId);
    }

    if (!months.has(month)) {
      months.set(month, { grossHours: 0, deductionHours: 0, netHours: 0, sources: new Set() });
      contexts.set(month, { seenEvents: new Set(), seenDeductionKeys: new Set() });
    }
    const accounting = buildGiaCongMachineAccounting(row, physicalEventsById, contexts.get(month));
    const total = months.get(month);
    total.grossHours = total.grossHours === null || accounting.grossHours === null
      ? null : total.grossHours + accounting.grossHours;
    total.deductionHours = total.deductionHours === null || accounting.deductionHours === null
      ? null : total.deductionHours + accounting.deductionHours;
    total.netHours = total.netHours === null || accounting.netHours === null ? null : total.netHours + accounting.netHours;
    total.sources.add(accounting.source);
  }

  return [...months].sort(([left], [right]) => left.localeCompare(right)).map(([year_month, total]) => ({
    process_code: 'GC',
    year_month,
    machine_hours: total.grossHours,
    machine_deduction_hours: total.deductionHours,
    net_machine_hours: total.netHours,
    source: total.sources.size === 1 ? [...total.sources][0] : 'MIXED',
  }));
}

module.exports = { buildGcMonthlyScoreSummaries, buildGcMachineMonthlySummaries };
