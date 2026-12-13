'use strict';

const { calculateProductionNgRate } = require('./productionNgRate.cjs');
const { calculateProductionRates } = require('./productionRates.cjs');

const {
  isXlbvReport,
  xlbvOperationalMetrics,
  DEFAULT_SETTINGS,
  asNumber,
  asInteger,
  asProcessQuantity,
  normalizeTrainingPercent,
  trainingFactor,
  defectQuantity,
  machineLineHours,
  resolveSettings,
  calculateAdjustedOutput,
  calculateMaiDoTarget,
  validProcessQuantity,
  strictProcessQuantity,
  commonHourlyNg
} = require('../../shared/productionMetricPrimitives.cjs');

function calculateNg(report = {}) {
  const details = Array.isArray(report.defects) ? report.defects : [];
  const can = String(report.process_code || '').trim().toUpperCase() === 'CAN' || Number(report.process_id) === 8;
  if (can || String(report.process_code || '').trim().toUpperCase() === 'EP' || [7,60003].includes(Number(report.process_id))) return commonHourlyNg(report,can?'CAN':'EP');
  if (!details.length) {
    const total = asInteger(report.tt_ng);
    return { allNg: total, countedNg: total };
  }
  const detailNg = details.reduce((sum, item) => sum + defectQuantity(item), 0);
  const explicitK2 = (String(report.process_code||'').trim().toUpperCase()==='K2' || Number(report.process_id)===5) && require('../../shared/inspectionK2Workbook.cjs').shortageHours(report.extra_data).present;
  const allNg=explicitK2?asInteger(report.tt_ng):detailNg;
  return { allNg, countedNg: allNg, detailNg };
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
  const inspection = ['K1','K2'].includes(String(report.process_code || '').trim().toUpperCase()) || [4,5].includes(Number(report.process_id));
  // Owner TT Kiểm: use the persisted productive hours, not total deductions.
  // F/CE category mapping is intentionally not inferred from legacy data.
  const commonHourly = ['CAN','EP'].includes(String(report.process_code || '').trim().toUpperCase()) || Number(report.process_id) === 8 || [7,60003].includes(Number(report.process_id));
  const resolved = resolveSettings(commonHourly ? {...settings,actual_time_formula:'DATABASE_SNAPSHOT',apply_training_percent:0,output_per_hour_formula:'ENTERED_OUTPUT_DIV_ACTUAL_TIME',achievement_formula:'OUTPUT_DIV_PLANNED_OUTPUT'} : inspection ? {...settings,actual_time_formula:'DATABASE_SNAPSHOT',apply_training_percent:1,output_formula:'ENTERED',output_per_hour_formula:'ADJUSTED_OUTPUT_DIV_ACTUAL_TIME',achievement_formula:'OUTPUT_DIV_PLANNED_OUTPUT'} : settings);
  const workingTime = asNumber(report.total_time);
  const deductionTime = asNumber(report.deduction_time);
  const actualTime = calculateActualTime(report, resolved, workingTime, deductionTime);
  const can = String(report.process_code || '').trim().toUpperCase() === 'CAN' || Number(report.process_id) === 8;
  const ok = commonHourly ? strictProcessQuantity(report.tt_ok,can?'CAN':'EP') : asInteger(report.tt_ok);
  const ng = calculateNg(report);
  const fallbackEnteredOutput = ok !== null && ng.countedNg !== null ? ok + ng.countedNg : null;
  const enteredOutput = commonHourly
    ? strictProcessQuantity(report.actual_output, can ? 'CAN' : 'EP')
    : asInteger(report.actual_output ?? fallbackEnteredOutput);
  const hasSnapshotField = Object.prototype.hasOwnProperty.call(report, 'training_percent_snapshot');
  const snapshotMissing = hasSnapshotField && (report.training_percent_snapshot === null || report.training_percent_snapshot === undefined || String(report.training_percent_snapshot).trim() === '');
  const trainingPercent = snapshotMissing
    ? null
    : normalizeTrainingPercent(hasSnapshotField ? report.training_percent_snapshot : report.training_percent);
  const factor = trainingPercent === null ? null : trainingPercent / 100;
  const standard = asNumber(report.standard_output);
  const machinePerformance = report.machinePerformance || report.machine_performance || null;
  const hasMachinePerformance = Number(machinePerformance?.machine_count || 0) > 0;

  const initialAdjustedOutput = inspection || commonHourly ? enteredOutput : calculateAdjustedOutput({
    enteredOutput,
    ok,
    countedNg: ng.countedNg,
    factor,
    settings: resolved
  });
  let { adjustedOutput, plannedOutput, outputPerHour, achievement, physicalOutput, physicalCapacity } = calculateProductionRates({
    adjustedOutput: initialAdjustedOutput,
    enteredOutput,
    actualTime,
    standard,
    factor,
    applyTrainingPercent: resolved.apply_training_percent,
    outputPerHourFormula: resolved.output_per_hour_formula,
    achievementFormula: resolved.achievement_formula,
    hasMachinePerformance: inspection ? false : hasMachinePerformance,
    machinePerformance,
    asNumber
  });

  if (commonHourly) {
    ({plannedOutput, achievement} = calculateMaiDoTarget({hours:actualTime,hourlyStandard:standard,factor:1,output:enteredOutput}));
    outputPerHour = actualTime > 0 && enteredOutput !== null ? enteredOutput / actualTime : null;
  }

  const ngRate = calculateProductionNgRate({
    formula: resolved.ng_rate_formula,
    enteredOutput,
    ok,
    allNg: ng.allNg
  });

  return {
    trainingPercent,
    trainingFactor: factor,
    trainingSnapshotAvailable: !snapshotMissing,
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
    outputPerHour,
    achievement,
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
