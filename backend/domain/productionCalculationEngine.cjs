'use strict';

const { calculateProductionNgRate } = require('./productionNgRate.cjs');
const { calculateProductionRates } = require('./productionRates.cjs');
const { shortageHours } = require('../../shared/inspectionK2Workbook.cjs');

const {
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
  calculateAdjustedOutput,
  calculateMaiDoTarget,
  calculateGcMachineLineMetrics,
  missingGcMachineWorkerMetrics,
  isXlbvReport,
  xlbvOperationalMetrics
} = require('../../shared/productionMetricPrimitives.cjs');

function cvkOperationalMetrics(report) {
  const metrics = xlbvOperationalMetrics(report);
  const zeroSnapshot = value => asNumber(value) === 0 ? 0 : null;
  const hasSnapshot = Object.prototype.hasOwnProperty.call(report, 'training_percent_snapshot');
  const raw = hasSnapshot ? report.training_percent_snapshot : report.training_percent;
  const missing = hasSnapshot && (raw == null || String(raw).trim() === '');
  const trainingPercent = missing ? null : normalizeTrainingPercent(raw);
  const enteredOutput = zeroSnapshot(report.actual_output);
  const ng = zeroSnapshot(report.tt_ng);
  return {...metrics, ok:zeroSnapshot(report.tt_ok), allNg:ng, countedNg:ng,
    enteredOutput, adjustedOutput:enteredOutput, standard:zeroSnapshot(report.standard_output),
    trainingPercent, trainingFactor:trainingPercent === null ? null : trainingPercent / 100,
    trainingSnapshotAvailable:!missing, outputPerHour:null, ngRate:null};
}

function sx3OperationalMetrics(report) {
  const metrics = xlbvOperationalMetrics(report);
  const raw = report.training_percent_snapshot;
  const percent = typeof raw === 'number' || typeof raw === 'string' ? (String(raw).trim() ? Number(raw) : NaN) : NaN;
  const trainingPercent = Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : null;
  const factor = trainingPercent === null ? null : trainingPercent / 100;
  const plan = metrics.enteredOutput !== null && metrics.actualTime !== null && metrics.standard !== null && factor !== null
    ? metrics.actualTime * metrics.standard * factor : null;
  const plannedOutput = Number.isFinite(plan) ? plan : null;
  return {...metrics, trainingPercent, trainingFactor:factor, trainingSnapshotAvailable:factor !== null,
    plannedOutput, achievement:plannedOutput > 0 ? metrics.enteredOutput / plannedOutput : null};
}

function isCanReport(report) {
  const code = String(report.process_code ?? '').trim().toUpperCase();
  return code === 'CAN' || (!code && [8, 60002].includes(Number(report.process_id)));
}

function hourlyProcessCode(report) {
  if (isCanReport(report)) return 'CAN';
  const code = String(report.process_code ?? '').trim().toUpperCase();
  return code === 'EP' || (!code && [7, 60003].includes(Number(report.process_id))) ? 'EP' : null;
}

function calculateNg(report = {}) {
  const hourlyCode = hourlyProcessCode(report);
  if (hourlyCode) return commonHourlyNg(report, hourlyCode);
  const details = Array.isArray(report.defects) ? report.defects : [];
  const code = String(report.process_code ?? '').trim().toUpperCase();
  const k2 = code === 'K2' || (!code && Number(report.process_id) === 5);
  if (k2) {
    const shortage = shortageHours(report.extra_data);
    if (shortage.present || !shortage.valid) {
      const total = shortage.valid ? strictProcessQuantity(report.tt_ng, 'K2') : null;
      return {allNg:total,countedNg:total,...(details.length ? {detailNg:details.reduce((sum,item)=>sum+defectQuantity(item),0)} : {})};
    }
  }
  if (!details.length) {
    const total = asInteger(report.tt_ng);
    return { allNg: total, countedNg: total };
  }
  const allNg = details.reduce((sum, item) => sum + defectQuantity(item), 0);
  return { allNg, countedNg: allNg };
}

function calculateActualTime(report = {}, settings = {}, workingTime = null, deductionTime = null) {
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
  return asNumber(report.actual_time);
}

function calculateProductionMetrics(report = {}, settings = {}) {
  if (isXlbvReport(report)) return xlbvOperationalMetrics(report);
  const sx3Code = String(report.process_code ?? '').trim().toUpperCase();
  if (sx3Code === 'CVK' || (!sx3Code && [30002,60006].includes(Number(report.process_id)))) return cvkOperationalMetrics(report);
  if (sx3Code === 'SX3' || (!sx3Code && [9,60005].includes(Number(report.process_id)))) return sx3OperationalMetrics(report);
  const hourlyCode = hourlyProcessCode(report);
  const code = String(report.process_code ?? '').trim().toUpperCase();
  const inspection = ['K1','K2'].includes(code) || (!code && [4,5].includes(Number(report.process_id)));
  const machinePerformance = report.machinePerformance || report.machine_performance || null;
  const isMai = code === 'MAI' || (!code && Number(report.process_id) === 2);
  const missingMaiRun = isMai && machinePerformance?.runHoursStatus === 'MISSING_RUN_HOURS';
  const hasMachinePerformance = Number(machinePerformance?.machine_count || 0) > 0 || missingMaiRun;
  const maiDo = ['MAI','DO'].includes(code) || (!code && [2,3,60001].includes(Number(report.process_id)));
  const maiDoWithoutMachine = !hasMachinePerformance && maiDo;
  const resolved = resolveSettings(hourlyCode ? {...settings, actual_time_formula:'DATABASE_SNAPSHOT', apply_training_percent:0, output_per_hour_formula:'ENTERED_OUTPUT_DIV_ACTUAL_TIME', achievement_formula:'OUTPUT_DIV_PLANNED_OUTPUT'} : (inspection || maiDoWithoutMachine) ? {...settings, actual_time_formula:'DATABASE_SNAPSHOT', apply_training_percent:1, output_per_hour_formula:'ADJUSTED_OUTPUT_DIV_ACTUAL_TIME', achievement_formula:'OUTPUT_DIV_PLANNED_OUTPUT'} : settings);
  const workingTime = asNumber(report.total_time);
  const deductionTime = asNumber(report.deduction_time);
  const actualTime = isMai ? asNumber(report.actual_time) : calculateActualTime(report, resolved, workingTime, deductionTime);
  const ok = hourlyCode ? strictProcessQuantity(report.tt_ok, hourlyCode) : asInteger(report.tt_ok);
  const ng = calculateNg(report);
  const fallbackEnteredOutput = ok !== null && ng.countedNg !== null ? ok + ng.countedNg : null;
  const enteredOutput = hourlyCode ? strictProcessQuantity(report.actual_output, hourlyCode) : asInteger(report.actual_output ?? fallbackEnteredOutput);
  const hasSnapshotField = Object.prototype.hasOwnProperty.call(report, 'training_percent_snapshot');
  const snapshotMissing = hasSnapshotField && (report.training_percent_snapshot === null || report.training_percent_snapshot === undefined || String(report.training_percent_snapshot).trim() === '');
  const maiSnapshot = asNumber(report.training_percent_snapshot);
  const trainingPercent = isMai ? (maiSnapshot !== null && maiSnapshot >= 0 && maiSnapshot <= 100 ? maiSnapshot : null) : snapshotMissing
    ? null
    : normalizeTrainingPercent(hasSnapshotField ? report.training_percent_snapshot : report.training_percent);
  const factor = trainingPercent === null ? null : trainingPercent / 100;
  const standard = asNumber(report.standard_output);
  // GC MACHINE worker credit is always sourced from saved worker-machine lines.
  // machinePerformance represents physical capacity and cannot override worker output.
  if (code === 'GC' && String(report.operation_mode ?? '').trim().toUpperCase() === 'MACHINE') {
    const raw = asNumber(report.training_percent_snapshot);
    const percent = raw !== null && raw >= 0 && raw <= 100 ? raw : null;
    const metrics = calculateGcMachineLineMetrics(report, resolved, percent, percent === null ? null : percent / 100, percent === null);
    if (metrics) return {...metrics, physicalOutput:null, physicalCapacity:null};
    return missingGcMachineWorkerMetrics(report);
  }

  // Explicit worker-plan mode must not apply training to both numerator and denominator.
  const maiDoWorkerPlan = isMai || (maiDo && hasMachinePerformance && resolved.achievement_formula === 'OUTPUT_DIV_PLANNED_OUTPUT');
  const initialAdjustedOutput = (hourlyCode || inspection || maiDoWithoutMachine || maiDoWorkerPlan) ? enteredOutput : calculateAdjustedOutput({
    enteredOutput,
    ok,
    countedNg: ng.countedNg,
    factor,
    settings: resolved
  });
  const { adjustedOutput, plannedOutput: ratePlannedOutput, outputPerHour, achievement: rateAchievement, physicalOutput, physicalCapacity } = calculateProductionRates({
    adjustedOutput: initialAdjustedOutput,
    enteredOutput,
    actualTime,
    standard,
    factor,
    applyTrainingPercent: resolved.apply_training_percent,
    outputPerHourFormula: resolved.output_per_hour_formula,
    achievementFormula: isMai ? 'OUTPUT_DIV_PLANNED_OUTPUT' : resolved.achievement_formula,
    hasMachinePerformance: inspection ? false : hasMachinePerformance,
    machinePerformance,
    asNumber
  });

  const { plannedOutput, achievement } = (maiDoWithoutMachine || maiDoWorkerPlan)
    ? calculateMaiDoTarget({ hours: actualTime, hourlyStandard: standard, factor: isMai || resolved.apply_training_percent ? factor : 1, output: enteredOutput })
    : { plannedOutput: ratePlannedOutput, achievement: rateAchievement };

  // The saved machine capacity is a separate physical metric. It must not
  // replace the worker's plan, which applies the historical training snapshot.
  const machinePlannedOutput = hasMachinePerformance
    ? (machinePerformance.maximum_output == null || String(machinePerformance.maximum_output).trim() === ''
      ? null : asNumber(machinePerformance.maximum_output))
    : null;
  const machineAchievement = machinePlannedOutput > 0 && adjustedOutput !== null
    ? adjustedOutput / machinePlannedOutput : null;

  const ngRate = calculateProductionNgRate({
    formula: resolved.ng_rate_formula,
    enteredOutput,
    ok,
    allNg: ng.allNg
  });

  return {
    trainingPercent,
    trainingFactor: factor,
    trainingSnapshotAvailable: isMai ? trainingPercent !== null : !snapshotMissing,
    workingTime,
    deductionTime,
    actualTime,
    ok,
    allNg: ng.allNg,
    countedNg: ng.countedNg,
    enteredOutput,
    adjustedOutput,
    standard,
    plannedOutput,
    machinePlannedOutput,
    machineAchievement,
    outputPerHour: isMai ? (actualTime > 0 && enteredOutput !== null ? enteredOutput / actualTime : null) : outputPerHour,
    achievement,
    runHoursStatus: machinePerformance?.runHoursStatus ?? null,
    physicalOutput,
    physicalCapacity,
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
