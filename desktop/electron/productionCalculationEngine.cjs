'use strict';

const {
  calculateMaiDoTarget,
  calculateGcMachineLineTarget,
  DEFAULT_SETTINGS,
  asNumber,
  asInteger,
  strictProcessQuantity,
  commonHourlyNg,
  normalizeTrainingPercent,
  trainingFactor,
  defectQuantity,
  machineLineHours,
  resolveSettings,
  parseJsonArray: parseArray,
  calculateAdjustedOutput: calculateSharedAdjustedOutput
} = (typeof process !== 'undefined' && process.versions?.node && typeof process.resourcesPath === 'string' ? require('./sharedDesktopResource.cjs').loadSharedResource('productionMetricPrimitives.cjs') : require('../../shared/productionMetricPrimitives.cjs'));

// Process/operation codes are compared case-insensitively (e.g. 'gc' / 'GC',
// 'machine' / 'MACHINE'). Restored after 7d2fe072 removed it while
// calculateProductionMetrics still depends on it.
function normalizeCode(value) {
  return String(value ?? '').trim().toUpperCase();
}

function isCanReport(report) {
  const code = String(report.process_code ?? '').trim().toUpperCase();
  return code === 'CAN' || (!code && [8, 60002].includes(Number(report.process_id)));
}

function calculateNg(report = {}) {
  if (isCanReport(report)) return commonHourlyNg(report, 'CAN');
  const details = Array.isArray(report.defects) ? report.defects : [];
  const databaseNg = asInteger(report.tt_ng);
  if (!details.length) return { allNg: databaseNg, countedNg: databaseNg };
  const detailNg = details.reduce((sum, item) => sum + defectQuantity(item), 0);
  const allNg = databaseNg === null ? detailNg : databaseNg;
  return { allNg, countedNg: allNg, detailNg };
}

function calculateActualTime(report = {}, settings = {}, workingTime = null, deductionTime = null) {
  // For approved database reports, actual_time is an immutable DB snapshot.
  // Never recompute it from working/deduction hours for Excel export.
  const databaseActualTime = asNumber(report.actual_time);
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
  let validLineStandards = true;
  let validLineHours = true;
  let validLineOk = true;
  let validLineNg = true;

  for (const line of lines) {
    const rawMachineHours = asNumber(line.machine_time_hours);
    if (rawMachineHours === null || rawMachineHours < 0) validLineHours = false;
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
    if (deductionHours > machineHours) validLineHours = false;
    const workedHours = Math.max(0, machineHours - deductionHours);

    const rawOk = asNumber(line.ok_quantity);
    const rawNg = asNumber(line.ng_quantity);
    if (rawOk === null || rawOk < 0) validLineOk = false;
    if (rawNg === null || rawNg < 0) validLineNg = false;
    const lineOk = Math.max(0, asInteger(line.ok_quantity) || 0);
    const lineNg = Math.max(0, asInteger(line.ng_quantity) || 0);
    const lineCountedNg = lineNg;
    const lineStandard = asNumber(line.standard_output);
    if (lineStandard === null || lineStandard < 0) validLineStandards = false;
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
    if (trainingMultiplier !== null && lineStandard !== null && lineStandard >= 0) plannedOutput += calculateGcMachineLineTarget(lineStandard, workedHours, trainingMultiplier);
  }

  const validOutput = validLineOk && validLineNg;
  if (!validLineOk) ok = null;
  if (!validLineNg) { allNg = null; countedNg = null; }
  if (!validOutput) { enteredOutput = null; adjustedOutput = null; }
  const outputPerHour = actualTime > 0 && validOutput ? adjustedOutput / actualTime : null;
  const plannedAvailable = validLineStandards && validLineHours && (!resolved.apply_training_percent || factor !== null);
  const resolvedPlannedOutput = plannedAvailable ? plannedOutput : null;
  const standard = actualTime > 0 && resolvedPlannedOutput !== null
    ? resolvedPlannedOutput / actualTime
    : null;
  const achievement = resolvedPlannedOutput > 0 && validOutput ? adjustedOutput / resolvedPlannedOutput : null;
  const ngDenominator = ok + allNg;
  const ngRate = !validOutput ? null : resolved.ng_rate_formula === 'NG_DIV_ENTERED_OUTPUT'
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
  const resolved = resolveSettings(settings);
  const sx3=normalizeCode(report.process_code)==='SX3'||Number(report.process_id)===9;
  const savedQuantity=value=>{
    if (!['number','string'].includes(typeof value)||!/^\d+(?:\.0+)?$/.test(String(value).trim())) return null;
    const n=Number(value);return Number.isSafeInteger(n)?n:null;
  };

  // These values are database columns. They are deliberately read directly
  // and are not recalculated for Excel. This keeps Desktop output identical to
  // the approved production_reports record.
  const workingTime = asNumber(report.total_time);
  const deductionTime = asNumber(report.deduction_time);
  const actualTime = asNumber(report.actual_time);
  const ok = isCanReport(report) ? strictProcessQuantity(report.tt_ok, 'CAN') : sx3?savedQuantity(report.tt_ok):asInteger(report.tt_ok);
  const ng = sx3?{allNg:savedQuantity(report.tt_ng),countedNg:savedQuantity(report.tt_ng)}:calculateNg(report);
  const enteredOutput = isCanReport(report) ? strictProcessQuantity(report.actual_output, 'CAN') : sx3?savedQuantity(report.actual_output):asInteger(report.actual_output);
  const hasTrainingSnapshot = Object.prototype.hasOwnProperty.call(report, 'training_percent_snapshot');
  const snapshotMissing = hasTrainingSnapshot
    && (report.training_percent_snapshot === null
      || report.training_percent_snapshot === undefined
      || String(report.training_percent_snapshot).trim() === '');
  const maiDoTraining = asNumber(report.training_percent_snapshot);
  const trainingPercent = ['MAI','DO','GC'].includes(normalizeCode(report.process_code))
    ? (maiDoTraining !== null && maiDoTraining >= 0 && maiDoTraining <= 100 ? maiDoTraining : null)
    : snapshotMissing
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

  const adjustedOutput = ['MAI','DO'].includes(normalizeCode(report.process_code)) ? asNumber(report.actual_output) : (sx3 || isCanReport(report))?enteredOutput:calculateAdjustedOutput({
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
    plannedOutput = asNumber(machinePerformance.maximum_output);
    achievement = plannedOutput && adjustedOutput !== null ? adjustedOutput / plannedOutput : null;
  } else {
    outputPerHour = actualTime && adjustedOutput !== null ? adjustedOutput / actualTime : null;
    achievement = outputPerHour !== null && standard ? outputPerHour / standard : null;
    plannedOutput = standard !== null && actualTime !== null && factor !== null
      ? standard * actualTime * factor
      : null;
  }

  if (['MAI','DO'].includes(normalizeCode(report.process_code))) {
    const net = (normalizeCode(report.operation_mode) === 'MACHINE' || hasMachinePerformance) && actualTime === 0 && workingTime !== null
      && deductionTime !== null && deductionTime >= 0 && workingTime >= deductionTime
      ? workingTime - deductionTime : actualTime;
    ({plannedOutput, achievement} = calculateMaiDoTarget({
      hours: net, hourlyStandard: standard, factor, output: adjustedOutput
    }));
    outputPerHour = net > 0 && adjustedOutput !== null && adjustedOutput >= 0 ? adjustedOutput / net : null;
  }

  if(sx3){
    plannedOutput=standard!==null&&actualTime!==null&&factor!==null&&standard>=0&&actualTime>=0?standard*actualTime*factor:null;
    achievement=plannedOutput>0&&enteredOutput!==null?enteredOutput/plannedOutput:null;
    outputPerHour=actualTime>0&&enteredOutput!==null?enteredOutput/actualTime:null;
  }
  let ngRate = null;
  if (resolved.ng_rate_formula === 'NG_DIV_ENTERED_OUTPUT') {
    ngRate = enteredOutput && ng.allNg !== null && Number.isFinite(ng.allNg) && ng.allNg >= 0 ? ng.allNg / enteredOutput : null;
  } else {
    const denominator = ok !== null && ng.allNg !== null ? ok + ng.allNg : null;
    ngRate = denominator ? ng.allNg / denominator : null;
  }

  if(sx3) ngRate=enteredOutput>0&&ng.allNg!==null?ng.allNg/enteredOutput:null;
  return {
    ...(sx3?{score:null}:{}),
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
