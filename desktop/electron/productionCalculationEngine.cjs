'use strict';

const {
  calculateMaiDoTarget,
  isXlbvReport,
  xlbvOperationalMetrics,
  DEFAULT_SETTINGS,
  asNumber,
  asInteger,
  asProcessQuantity,
  strictProcessQuantity,
  commonHourlyNg,
  normalizeTrainingPercent,
  trainingFactor,
  defectQuantity,
  machineLineHours,
  resolveSettings,
  parseJsonArray: parseArray,
  calculateAdjustedOutput: calculateSharedAdjustedOutput
} = require(typeof process.resourcesPath === 'string' && require('node:fs').existsSync(require('node:path').join(process.resourcesPath, 'shared', 'productionMetricPrimitives.cjs')) ? require('node:path').join(process.resourcesPath, 'shared', 'productionMetricPrimitives.cjs') : '../../shared/productionMetricPrimitives.cjs');

// Process/operation codes are compared case-insensitively (e.g. 'gc' / 'GC',
// 'machine' / 'MACHINE'). Restored after 7d2fe072 removed it while
// calculateProductionMetrics still depends on it.
function normalizeCode(value) {
  return String(value ?? '').trim().toUpperCase();
}

function explicitK2Shortage(report) {
  if (normalizeCode(report.process_code) !== 'K2' && Number(report.process_id) !== 5) return null;
  let extra = report.extra_data;
  if (typeof extra === 'string') { try { extra = JSON.parse(extra); } catch { throw new Error('Invalid K2 metadata'); } }
  if (!extra || !Object.prototype.hasOwnProperty.call(extra,'k2_shortage_hours')) return null;
  const f = extra.k2_shortage_hours;
  if (typeof f !== 'number' || !Number.isFinite(f) || f < 0 || f > 12) throw new Error('Invalid K2 shortage hours');
  return f;
}
// Export and snapshot consumers may supply only the numeric process ID.
function resolveHourlyProcessCode(report) {
  const code = normalizeCode(report.process_code);
  return [8,60002].includes(Number(report.process_id)) ? 'CAN' : [7,60003].includes(Number(report.process_id)) ? 'EP' : Number(report.process_id) === 5 ? 'K2' : Number(report.process_id) === 4 ? 'K1' : code;
}

function calculateNg(report = {}) {
  const processCode = resolveHourlyProcessCode(report);
  const details = Array.isArray(report.defects) ? report.defects : [];
  if (['CAN','EP'].includes(processCode)) return commonHourlyNg(report,processCode);
  const databaseNg = asProcessQuantity(report.tt_ng,processCode);
  if (!details.length) return { allNg: databaseNg, countedNg: databaseNg, ...(explicitK2Shortage(report)!==null ? {detailNg:0} : {}) };
  const detailNg = processCode==='CAN'
    ? details.reduce((sum,item)=>sum+Math.round(defectQuantity(item,'CAN')*100),0)/100
    : details.reduce((sum,item)=>sum+defectQuantity(item,processCode),0);
  if (explicitK2Shortage(report) !== null) {
    const counted = details.reduce((sum,item)=>sum+(['TÁI ĐI CVN','KQD'].includes(String(item.defect_name ?? item.defect_type_name ?? '').normalize('NFC').trim().replace(/\s+/g,' ').toUpperCase()) ? 0 : defectQuantity(item)),0);
    return {allNg: databaseNg === null ? counted : databaseNg, countedNg: databaseNg === null ? counted : databaseNg, detailNg};
  }
  const allNg = databaseNg === null ? detailNg : databaseNg;
  return { allNg, countedNg: allNg, detailNg };
}

function calculateActualTime(report = {}, settings = {}, workingTime = null, deductionTime = null) {
  // For approved database reports, actual_time is an immutable DB snapshot.
  // Never recompute it from working/deduction hours for Excel export.
  const databaseActualTime = asNumber(report.actual_time);
  const f = explicitK2Shortage(report);
  if (f !== null) {
    const v = asNumber(report.total_time);
    const w = v === null ? null : v-f;
    if (w === null || w < 0 || v > 12 || (databaseActualTime !== null && Math.abs(databaseActualTime-w)>.02)) throw new Error('K2 V-F does not match stored W');
    return w;
  }
  if (databaseActualTime !== null) return databaseActualTime;

  const resolved = resolveSettings(settings);
  const working = workingTime === null ? asNumber(report.total_time) : asNumber(workingTime);
  const deduction = deductionTime === null ? asNumber(report.deduction_time) : asNumber(deductionTime);

  if (resolved.actual_time_formula === 'WORKING_MINUS_DEDUCTION') {
    return working === null ? null : Math.max(0, working - (deduction || 0));
  }
  if (resolved.actual_time_formula === 'MACHINE_LINES_SUM') {
    const sum = machineLineHours(report);
    return sum > 0 ? sum : asNumber(report.actual_time);
  }
  return databaseActualTime;
}

function calculateAdjustedOutput({ enteredOutput, ok, countedNg, factor, settings = {}, databaseOutput = null }) {
  // Preserve approved database output instead of recalculating it.
  if (databaseOutput !== null && databaseOutput !== undefined) return asInteger(databaseOutput);
  return calculateSharedAdjustedOutput({ enteredOutput, ok, countedNg, factor, settings });
}

function positiveHours(value) {
  return Math.max(0, asNumber(value) || 0);
}

// GC MACHINE stores Worker credit on machine lines and intentionally writes
// zero to the parent report's time/output fields. Aggregate the line-level
// Worker values here; never substitute shared physical event hours.
function calculateGcMachineLineMetrics(report, resolved, trainingPercent, factor, snapshotMissing) {
  const lines = Array.isArray(report.machineLines) ? report.machineLines : [];
  if (!lines.length) return null;

  const positiveDetails = (value) => parseArray(value)
    .map((item) => ({ ...item, hours: positiveHours(item?.hours) }))
    .filter((item) => item.hours > 0);
  const reportDeductions = positiveDetails(report.deductions);
  const allowReportFallback = lines.length === 1;
  let workingTime = 0;
  let deductionTime = 0;
  let actualTime = 0;
  let ok = 0;
  let allNg = 0;
  let countedNg = 0;
  let enteredOutput = 0;
  let adjustedOutput = 0;
  let plannedOutput = 0;

  for (const line of lines) {
    const machineHours = positiveHours(line.machine_time_hours);
    const lineDeductions = positiveDetails(
      parseArray(line.deductions).length ? line.deductions : line.deductions_json
    );
    const reportLineDeductions = lineDeductions.length
      ? lineDeductions
      : (allowReportFallback ? reportDeductions : []);
    const detailHours = reportLineDeductions.reduce((sum, item) => sum + item.hours, 0);
    const fallbackHours = Math.max(
      positiveHours(line.deduction_time_hours),
      positiveHours(line.adjustment_minutes) / 60,
      allowReportFallback && !reportLineDeductions.length ? positiveHours(report.deduction_time) : 0
    );
    const deductionHours = reportLineDeductions.length ? detailHours : fallbackHours;
    const workedHours = Math.max(0, machineHours - deductionHours);

    const lineOk = Math.max(0, asInteger(line.ok_quantity) || 0);
    const lineNg = Math.max(0, asInteger(line.ng_quantity) || 0);
    const lineCountedNg = lineNg;
    const lineStandard = positiveHours(line.standard_output);
    const trainingMultiplier = resolved.apply_training_percent
      ? (factor === null ? null : factor)
      : 1;

    workingTime += machineHours;
    deductionTime += deductionHours;
    actualTime += workedHours;
    ok += lineOk;
    allNg += lineNg;
    countedNg += lineCountedNg;
    enteredOutput += lineOk + lineNg;
    adjustedOutput += lineOk + lineCountedNg;
    if (trainingMultiplier !== null) plannedOutput += Math.round(lineStandard * workedHours * trainingMultiplier);
  }

  const outputPerHour = actualTime > 0 ? adjustedOutput / actualTime : null;
  const plannedAvailable = !resolved.apply_training_percent || factor !== null;
  const resolvedPlannedOutput = plannedAvailable ? plannedOutput : null;
  const standard = actualTime > 0 && resolvedPlannedOutput !== null
    ? resolvedPlannedOutput / actualTime
    : null;
  const achievement = resolvedPlannedOutput > 0 ? adjustedOutput / resolvedPlannedOutput : null;
  const ngDenominator = ok + allNg;
  const ngRate = resolved.ng_rate_formula === 'NG_DIV_ENTERED_OUTPUT'
    ? (enteredOutput > 0 ? allNg / enteredOutput : null)
    : (ngDenominator > 0 ? allNg / ngDenominator : null);

  return {
    trainingPercent,
    trainingFactor: factor,
    trainingSnapshotAvailable: !snapshotMissing,
    workingTime,
    deductionTime,
    actualTime,
    ok,
    allNg,
    countedNg,
    enteredOutput,
    adjustedOutput,
    standard,
    plannedOutput: resolvedPlannedOutput,
    outputPerHour,
    achievement,
    ngRate,
    hasMachinePerformance: false
  };
}

function calculateProductionMetrics(report = {}, settings = {}) {
  if (isXlbvReport(report)) return xlbvOperationalMetrics(report);
  const processCode = resolveHourlyProcessCode(report);
  const resolved = resolveSettings(settings);

  // These values are database columns. They are deliberately read directly
  // and are not recalculated for Excel. This keeps Desktop output identical to
  // the approved production_reports record.
  const workingTime = asNumber(report.total_time);
  const deductionTime = asNumber(report.deduction_time);
  const actualTime = explicitK2Shortage(report) !== null ? calculateActualTime(report,settings) : asNumber(report.actual_time);
  const commonHourly = ['CAN','EP'].includes(processCode);
  const ok = commonHourly ? strictProcessQuantity(report.tt_ok,processCode) : asProcessQuantity(report.tt_ok,processCode);
  const ng = calculateNg(report);
  const enteredOutput = commonHourly ? strictProcessQuantity(report.actual_output,processCode) : asProcessQuantity(report.actual_output,processCode);
  const hasTrainingSnapshot = Object.prototype.hasOwnProperty.call(report, 'training_percent_snapshot');
  const snapshotMissing = hasTrainingSnapshot
    && (report.training_percent_snapshot === null
      || report.training_percent_snapshot === undefined
      || String(report.training_percent_snapshot).trim() === '');
  const trainingPercent = snapshotMissing
    ? null
    : normalizeTrainingPercent(
      hasTrainingSnapshot ? report.training_percent_snapshot : report.training_percent
    );
  const factor = trainingPercent === null ? null : trainingPercent / 100;
  const standard = asNumber(report.standard_output);
  const isGcMachineReport = normalizeCode(report.process_code) === 'GC'
    && normalizeCode(report.operation_mode) === 'MACHINE';
  if (isGcMachineReport) {
    const gcMetrics = calculateGcMachineLineMetrics(report, resolved, trainingPercent, factor, snapshotMissing);
    if (gcMetrics) return gcMetrics;
  }

  const machinePerformance = report.machinePerformance || report.machine_performance || null;
  const hasMachinePerformance = Number(machinePerformance?.machine_count || 0) > 0;

  const isInspection = ['K1','K2'].includes(normalizeCode(report.process_code));
  const adjustedOutput = isInspection || ['CAN','EP'].includes(processCode) ? enteredOutput : calculateAdjustedOutput({
    enteredOutput,
    ok,
    countedNg: ng.countedNg,
    factor,
    settings: resolved,
    databaseOutput: enteredOutput
  });

  let outputPerHour = null;
  let achievement = null;
  let plannedOutput = null;

  if (hasMachinePerformance) {
    // Machine performance is itself a backend snapshot. Preserve it when it
    // exists, otherwise use the DB report fields above.
    outputPerHour = actualTime && adjustedOutput !== null ? adjustedOutput / actualTime : null;
    const physicalCapacity = asNumber(machinePerformance.maximum_output);
    // Worker target uses the saved net working hours and historical hourly rate.
    // Physical maximum_output remains a separate machine-capacity snapshot.
    if (['MAI','DO'].includes(normalizeCode(report.process_code))) {
      const net = actualTime === 0 && workingTime !== null && deductionTime !== null && workingTime >= deductionTime
        ? workingTime - deductionTime : actualTime;
      ({plannedOutput, achievement} = calculateMaiDoTarget({
        hours: net, hourlyStandard: standard, factor, output: adjustedOutput
      }));
    } else {
      plannedOutput = physicalCapacity;
      achievement = plannedOutput ? adjustedOutput / plannedOutput : null;
    }
  } else {
    outputPerHour = actualTime && adjustedOutput !== null ? adjustedOutput / actualTime : null;
    achievement = outputPerHour !== null && standard ? outputPerHour / standard : null;
    plannedOutput = standard !== null && actualTime !== null && factor !== null
      ? standard * actualTime * factor
      : null;
    if (['MAI','DO'].includes(normalizeCode(report.process_code))) {
      ({plannedOutput, achievement} = calculateMaiDoTarget({hours:actualTime,hourlyStandard:standard,factor,output:adjustedOutput}));
    }
  }

  // GC PRODUCT worker achievement is independent of physical machine capacity.
  // The historical training factor applies to the worker plan exactly once.
  if (isInspection || (normalizeCode(report.process_code) === 'GC' && !isGcMachineReport)) {
    ({plannedOutput, achievement} = calculateMaiDoTarget({hours:actualTime,hourlyStandard:standard,factor,output:adjustedOutput}));
  }

  if (['CAN','EP'].includes(processCode)) {
    ({plannedOutput, achievement} = calculateMaiDoTarget({hours:actualTime,hourlyStandard:standard,factor:1,output:enteredOutput}));
    outputPerHour = actualTime > 0 && enteredOutput !== null ? enteredOutput / actualTime : null;
  }

  let ngRate = null;
  if (resolved.ng_rate_formula === 'NG_DIV_ENTERED_OUTPUT') {
    ngRate = enteredOutput && ng.allNg !== null ? ng.allNg / enteredOutput : null;
  } else {
    const denominator = ok !== null && ng.allNg !== null ? ok + ng.allNg : null;
    ngRate = denominator ? ng.allNg / denominator : null;
  }

  return {
    trainingPercent,
    trainingFactor: factor,
    trainingSnapshotAvailable: !(
      Object.prototype.hasOwnProperty.call(report, 'training_percent_snapshot')
      && (report.training_percent_snapshot === null || report.training_percent_snapshot === undefined || String(report.training_percent_snapshot).trim() === '')
    ),
    workingTime,
    deductionTime,
    actualTime,
    ok,
    allNg: ng.allNg,
    countedNg: ng.countedNg,
    detailNg: ng.detailNg,
    enteredOutput,
    adjustedOutput,
    standard,
    plannedOutput,
    outputPerHour,
    achievement,
    ngRate,
    hasMachinePerformance
  };
}

module.exports = {
  DEFAULT_SETTINGS,
  asNumber,
  asInteger,
  normalizeTrainingPercent,
  trainingFactor,
  calculateNg,
  machineLineHours,
  resolveSettings,
  calculateActualTime,
  calculateAdjustedOutput,
  calculateProductionMetrics
};
