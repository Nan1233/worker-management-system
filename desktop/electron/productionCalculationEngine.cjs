'use strict';

const {
  calculateMaiDoTarget,
  isXlbvReport,
  xlbvOperationalMetrics,
  calculateGcMachineLineMetrics,
  missingGcMachineWorkerMetrics,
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
  calculateAdjustedOutput: calculateSharedAdjustedOutput
} = (typeof process !== 'undefined' && process.versions?.node && typeof process.resourcesPath === 'string' ? require('./sharedDesktopResource.cjs').loadSharedResource('productionMetricPrimitives.cjs') : require('../../shared/productionMetricPrimitives.cjs'));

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
  if (code) return code;
  return [8,60002].includes(Number(report.process_id)) ? 'CAN' : [7,60003].includes(Number(report.process_id)) ? 'EP' : Number(report.process_id) === 5 ? 'K2' : Number(report.process_id) === 4 ? 'K1' : code;
}

function isCanReport(report) {
  const code = String(report.process_code ?? '').trim().toUpperCase();
  return code === 'CAN' || (!code && [8, 60002].includes(Number(report.process_id)));
}

function calculateNg(report = {}) {
  const processCode = resolveHourlyProcessCode(report);
  const details = Array.isArray(report.defects) ? report.defects : [];
  if (['CAN','EP'].includes(processCode)) return commonHourlyNg(report,processCode);
  const databaseNg = processCode === 'K2' ? strictProcessQuantity(report.tt_ng,processCode) : asProcessQuantity(report.tt_ng,processCode);
  if (!details.length) return { allNg: databaseNg, countedNg: databaseNg, ...(explicitK2Shortage(report)!==null ? {detailNg:0} : {}) };
  const detailNg = processCode==='CAN'
    ? details.reduce((sum,item)=>sum+Math.round(defectQuantity(item,'CAN')*100),0)/100
    : details.reduce((sum,item)=>sum+defectQuantity(item,processCode),0);
  if (processCode === 'K2') {
    // Stored counted NG was validated against the official catalogue by the writer.
    // A missing approved snapshot must not be inferred from detail rows.
    return {allNg: databaseNg, countedNg: databaseNg, detailNg};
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
    if (!require('../../shared/inspectionK2Workbook.cjs').validateK2Hours(report).valid) throw new Error('K2 V-F does not match stored W');
    return databaseActualTime;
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


function cvkOperationalMetrics(report) {
  // Keep Desktop's approved-row projection aligned with Backend CVK semantics.
  // CVK snapshots are whole-piece values; absent/invalid snapshots stay unknown.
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

function calculateProductionMetrics(report = {}, settings = {}) {
  if (isXlbvReport(report)) return xlbvOperationalMetrics(report);
  const rawProcessCode = normalizeCode(report.process_code);
  if (rawProcessCode === 'CVK' || (!rawProcessCode && [30002,60006].includes(Number(report.process_id)))) {
    return cvkOperationalMetrics(report);
  }
  const resolved = resolveSettings(settings);
  const processCode = resolveHourlyProcessCode(report);
  const isMai = rawProcessCode === 'MAI' || (!rawProcessCode && Number(report.process_id) === 2);
  const sx3=normalizeCode(report.process_code)==='SX3'||(!normalizeCode(report.process_code)&&[9,60005].includes(Number(report.process_id)));
  const savedQuantity=value=>{
    if (!['number','string'].includes(typeof value)||!/^\d+(?:\.0+)?$/.test(String(value).trim())) return null;
    const n=Number(value);return Number.isSafeInteger(n)?n:null;
  };

  // These values are database columns. They are deliberately read directly
  // and are not recalculated for Excel. This keeps Desktop output identical to
  // the approved production_reports record.
  const workingTime = asNumber(report.total_time);
  const deductionTime = asNumber(report.deduction_time);
  let actualTime = explicitK2Shortage(report) !== null ? calculateActualTime(report,settings) : asNumber(report.actual_time);
  const commonHourly = ['CAN','EP'].includes(processCode);
  const ok = commonHourly || processCode==='K2' ? strictProcessQuantity(report.tt_ok,processCode) : sx3?savedQuantity(report.tt_ok):asProcessQuantity(report.tt_ok,processCode);
  const ng = sx3?{allNg:savedQuantity(report.tt_ng),countedNg:savedQuantity(report.tt_ng)}:calculateNg(report);
  const enteredOutput = commonHourly || processCode==='K2' ? strictProcessQuantity(report.actual_output,processCode) : sx3?savedQuantity(report.actual_output):asProcessQuantity(report.actual_output,processCode);
  const hasTrainingSnapshot = Object.prototype.hasOwnProperty.call(report, 'training_percent_snapshot');
  const snapshotMissing = hasTrainingSnapshot
    && (report.training_percent_snapshot === null
      || report.training_percent_snapshot === undefined
      || String(report.training_percent_snapshot).trim() === '');
  const maiDoTraining = asNumber(report.training_percent_snapshot);
  const trainingPercent = isMai || sx3 || processCode==='K2' || ['MAI','DO','GC'].includes(normalizeCode(report.process_code))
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
    const gcMetrics = calculateGcMachineLineMetrics(report, resolved, trainingPercent, factor, trainingPercent === null);
    // Keep physical event KPIs separate, matching the Backend GC worker contract.
    if (gcMetrics) return {...gcMetrics, physicalOutput:null, physicalCapacity:null};
    return missingGcMachineWorkerMetrics(report);
  }

  const machinePerformance = report.machinePerformance || report.machine_performance || null;
  const missingMaiRun = isMai && machinePerformance?.runHoursStatus === 'MISSING_RUN_HOURS';
  const hasMachinePerformance = Number(machinePerformance?.machine_count || 0) > 0 || missingMaiRun;

  const isInspection = ['K1','K2'].includes(processCode);
  const adjustedOutput = (isMai || normalizeCode(report.process_code) === 'DO') ? asNumber(report.actual_output) : (sx3 || isInspection || commonHourly)?enteredOutput:calculateAdjustedOutput({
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
  let machinePlannedOutput = null;
  let machineAchievement = null;

  if (hasMachinePerformance) {
    // Machine performance is itself a backend snapshot. Preserve it when it
    // exists, otherwise use the DB report fields above.
    outputPerHour = actualTime && adjustedOutput !== null ? adjustedOutput / actualTime : null;
    machinePlannedOutput = machinePerformance.maximum_output == null || String(machinePerformance.maximum_output).trim() === '' ? null : asNumber(machinePerformance.maximum_output);
    machineAchievement = machinePlannedOutput > 0 && adjustedOutput !== null ? adjustedOutput / machinePlannedOutput : null;
    // Do not replace worker credit with physical machine capacity on MAI.
    if (!isMai) {
      plannedOutput = machinePlannedOutput;
      achievement = machineAchievement;
    }
  } else {
    outputPerHour = actualTime && adjustedOutput !== null ? adjustedOutput / actualTime : null;
    achievement = outputPerHour !== null && standard ? outputPerHour / standard : null;
    plannedOutput = standard !== null && actualTime !== null && factor !== null
      ? standard * actualTime * factor
      : null;
  }

  if (isMai || normalizeCode(report.process_code) === 'DO') {
    const net = !isMai && (normalizeCode(report.operation_mode) === 'MACHINE' || hasMachinePerformance) && actualTime === 0 && workingTime !== null
      && deductionTime !== null && deductionTime >= 0 && workingTime >= deductionTime
      ? workingTime - deductionTime : actualTime;
    actualTime = net;
    ({plannedOutput, achievement} = calculateMaiDoTarget({
      hours: net, hourlyStandard: standard, factor, output: adjustedOutput
    }));
    outputPerHour = net > 0 && adjustedOutput !== null && adjustedOutput >= 0 ? adjustedOutput / net : null;
  }

  // GC PRODUCT worker achievement is independent of physical machine capacity.
  // The historical training factor applies to the worker plan exactly once.
  if (normalizeCode(report.process_code) === 'GC' && !isGcMachineReport) {
    ({plannedOutput, achievement} = calculateMaiDoTarget({hours:actualTime,hourlyStandard:standard,factor,output:adjustedOutput}));
  }

  if (isInspection) {
    ({plannedOutput, achievement} = calculateMaiDoTarget({hours:actualTime,hourlyStandard:standard,factor,output:adjustedOutput}));
  }

  if (commonHourly) {
    ({plannedOutput, achievement} = calculateMaiDoTarget({hours:actualTime,hourlyStandard:standard,factor:1,output:enteredOutput}));
    outputPerHour = actualTime > 0 && enteredOutput !== null ? enteredOutput / actualTime : null;
  }

  if(sx3){
    plannedOutput=enteredOutput!==null&&standard!==null&&actualTime!==null&&factor!==null&&standard>=0&&actualTime>=0?standard*actualTime*factor:null;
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
    trainingSnapshotAvailable: isMai ? trainingPercent !== null : !(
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
    machinePlannedOutput,
    machineAchievement,
    outputPerHour,
    achievement,
    ngRate,
    hasMachinePerformance,
    runHoursStatus: machinePerformance?.runHoursStatus ?? null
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
