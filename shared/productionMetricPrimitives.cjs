'use strict';

// Shared, environment-independent primitives for backend calculations and
// Desktop Excel snapshots. The engines intentionally retain separate rules
// for approved database snapshots versus editable report calculations.
const DEFAULT_SETTINGS = Object.freeze({
  apply_training_percent: 1,
  output_formula: 'ENTERED_X_TRAINING',
  output_per_hour_formula: 'ADJUSTED_OUTPUT_DIV_ACTUAL_TIME',
  achievement_formula: 'OUTPUT_PER_HOUR_DIV_STANDARD',
  ng_rate_formula: 'NG_DIV_OK_PLUS_NG',
  actual_time_formula: 'DATABASE_SNAPSHOT'
});

function asNumber(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const text = String(value).replace(/,/g, '').trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function asInteger(value) {
  const number = asNumber(value);
  return number === null ? null : Math.round(number);
}

// CAN quantities are kilograms; preserve their decimal value. All other
// processes retain their existing whole-piece calculation.
function asProcessQuantity(value, processCode) {
  return String(processCode ?? '').trim().toUpperCase() === 'CAN' ? asNumber(value) : asInteger(value);
}

// Validate before converting to hundredths; no rounding of invalid input.
function validProcessQuantity(value, processCode) {
  if (typeof value !== 'number' && typeof value !== 'string') return false;
  const raw=String(value).trim();
  const can=String(processCode??'').trim().toUpperCase()==='CAN';
  return (can ? /^\d+(?:\.\d{1,2})?$/ : /^\d+(?:\.0+)?$/).test(raw)
    && Number.isSafeInteger(Math.round(Number(raw)*(can?100:1))) && Number(raw)>=0;
}
// Approved CAN/EP snapshots must not turn invalid or missing quantities into zero.
function strictProcessQuantity(value, processCode) {
  return validProcessQuantity(value,processCode) ? Number(value) : null;
}
function commonHourlyNg(report, code) {
  const details = Array.isArray(report.defects) ? report.defects : [];
  const scale = String(code ?? '').trim().toUpperCase() === 'CAN' ? 100 : 1;
  const units = details.every(item => validProcessQuantity(item?.quantity,code))
    ? details.reduce((sum,item)=>sum+quantityUnits(item.quantity,code),0) : NaN;
  const detailNg = Number.isSafeInteger(units) ? units/scale : null;
  const stored = report.tt_ng;
  const total = stored == null ? (details.length ? detailNg : null) : strictProcessQuantity(stored,code);
  return {allNg:total,countedNg:total,...(details.length ? {detailNg} : {})};
}
function quantityUnits(value, processCode) {
  if (!validProcessQuantity(value,processCode)) throw new RangeError('Invalid production quantity');
  return Math.round(Number(value)*(String(processCode??'').trim().toUpperCase()==='CAN'?100:1));
}
function normalizeTrainingPercent(value, defaultPercent = 100) {
  if (value === null || value === undefined) return defaultPercent;
  if (typeof value === 'string' && value.trim() === '') return defaultPercent;
  const number = asNumber(value);
  if (number === null) return defaultPercent;
  return Math.min(100, Math.max(0, number));
}

function trainingFactor(value, defaultPercent = 100) {
  return normalizeTrainingPercent(value, defaultPercent) / 100;
}

function defectQuantity(item, processCode) {
  return asProcessQuantity(item?.quantity, processCode) || 0;
}

function machineLineHours(report = {}) {
  const lines = Array.isArray(report.machineLines) ? report.machineLines : [];
  return lines.reduce((sum, line) => (
    sum + (asNumber(line?.hours ?? line?.actual_time ?? line?.machine_time) || 0)
  ), 0);
}

function resolveSettings(settings = {}) {
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

const parseJsonArray = (value) => {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed : [];
  } catch (_error) {
    return [];
  }
};

function hasMachineReference(report, lines) {
  const mode = String(report.operation_mode || '').trim().toUpperCase();
  return lines.length > 0
    || mode === 'MACHINE'
    || (!mode && [report.machine_no, report.machine_code, report.machine]
      .some((value) => String(value ?? '').trim() !== ''));
}

function calculateAdjustedOutput({ enteredOutput, ok, countedNg, factor, settings = {}, processCode }) {
  const quantity = value => asProcessQuantity(value, processCode);
  const resolved = resolveSettings(settings);
  const { output_formula: formula, apply_training_percent: applyTrainingPercent } = resolved;

  if (formula === 'ENTERED_OUTPUT') {
    return enteredOutput === null ? null : quantity(enteredOutput);
  }

  if (formula === 'OK_PLUS_NG') {
    return ok === null || countedNg === null ? null : quantity(ok + countedNg);
  }

  const baseOutput = formula === 'OK_X_TRAINING' ? ok : enteredOutput;
  if (baseOutput === null || (applyTrainingPercent && factor === null)) {
    return null;
  }

  const trainingMultiplier = applyTrainingPercent ? factor : 1;
  return quantity(baseOutput * trainingMultiplier);
}

// Preserve read-only object identity for exports; validators request a shallow copy.
function parseExtraData(value, copyObject = false) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return copyObject ? { ...value } : value;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }
  return {};
}

function appendDeductionEntry(target, id, code, name, hours) {
  const key = id ? 'ID:' + id : (code ? 'CODE:' + code.toUpperCase() : 'NAME:' + name.toUpperCase());
  const existing = target.find((entry) => entry._key === key);
  if (existing) existing.hours += hours;
  else target.push({
    _key: key,
    ...(id ? { deduction_type_id: id } : {}),
    deduction_code: code,
    deduction_name: name,
    hours
  });
}

// MAI/DO December 2026 TT Mài AG/AI and TT Đo AC/AE.
// Callers supply the already-resolved productivity hours; do not infer deductions here.
// Training is a DB percentage converted once at the boundary.
function calculateMaiDoTarget({ hours, hourlyStandard, factor, output }) {
  const valid = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const plannedOutput = valid(hours) && valid(hourlyStandard) && valid(factor) && factor <= 1
    ? hours * hourlyStandard * factor : null;
  return { plannedOutput, achievement: plannedOutput > 0 && valid(output) ? output / plannedOutput : null };
}

// TỔNG ĐIỂM!I6/R6. Caller supplies one employee/process/month's
// approved rows only. Missing inputs are not silently counted as zero.
function calculateMaiDoMonthlyScore(rows) {
  const invalid = {output:null,plannedOutput:null,achievement:null,score:null};
  if (!Array.isArray(rows) || !rows.length) return invalid;
  let output=0, plannedOutput=0;
  for (const row of rows) {
    if (![row?.output,row?.plannedOutput].every(v=>typeof v==='number' && Number.isFinite(v) && v>=0)) return invalid;
    output += row.output;
    plannedOutput += row.plannedOutput;
  }
  if (!Number.isFinite(output) || !Number.isFinite(plannedOutput)) return invalid;
  if (plannedOutput===0) return {output,plannedOutput,achievement:null,score:null};
  const achievement=output/plannedOutput;
  const score=achievement>=1.01?30:achievement>.95?25:achievement>.9?20:achievement>.85?15:achievement>=.8?10:0;
  return {output,plannedOutput,achievement,score};
}

// GC MACHINE: round each worker participation line before aggregation.
// Callers resolve deductions and training policy; physical events are not inputs.
function calculateGcMachineLineTarget(hourlyStandard, workedHours, factor) {
  return Math.round(hourlyStandard * workedHours * factor);
}

function positiveHours(value) {
  return Math.max(0, asNumber(value) || 0);
}

// GC MACHINE stores Worker credit on machine lines and intentionally writes
// zero to the parent report's time/output fields. Aggregate the line-level
// Worker values here; never substitute shared physical event hours.
// A legacy GC MACHINE parent without saved worker-machine lines cannot prove
// worker credit. Zero placeholders and physical machine KPIs are not substitutes.
function missingGcMachineWorkerMetrics(report = {}) {
  const raw = asNumber(report.training_percent_snapshot);
  const trainingPercent = raw !== null && raw >= 0 && raw <= 100 ? raw : null;
  return {
    trainingPercent,
    trainingFactor: trainingPercent === null ? null : trainingPercent / 100,
    trainingSnapshotAvailable: trainingPercent !== null,
    workingTime: null, deductionTime: null, actualTime: null,
    ok: null, allNg: null, countedNg: null,
    enteredOutput: null, adjustedOutput: null, standard: null,
    plannedOutput: null, outputPerHour: null, achievement: null, ngRate: null,
    hasMachinePerformance: false, physicalOutput: null, physicalCapacity: null
  };
}

function calculateGcMachineLineMetrics(report, resolved, trainingPercent, factor, snapshotMissing) {
  const lines = Array.isArray(report.machineLines) ? report.machineLines : [];
  if (!lines.length) return null;

  const positiveDetails = (value) => parseJsonArray(value)
    .map((item) => ({ ...item, hours: positiveHours(item?.hours) }))
    .filter((item) => item.hours > 0);
  const rawReportDeductions = parseJsonArray(report.deductions);
  const reportDeductions = positiveDetails(rawReportDeductions);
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
    const hasSavedActualHours = line.actual_time_hours != null && String(line.actual_time_hours).trim() !== '';
    const savedActualHours = asNumber(line.actual_time_hours);
    const rawLineDeductions = parseJsonArray(line.deductions).length
      ? parseJsonArray(line.deductions) : parseJsonArray(line.deductions_json);
    const lineDeductions = positiveDetails(rawLineDeductions);
    if (rawLineDeductions.some(item => asNumber(item?.hours) === null || asNumber(item?.hours) < 0)) validLineHours = false;
    const usesReportFallback = allowReportFallback && !hasSavedActualHours && !rawLineDeductions.length;
    if (usesReportFallback && rawReportDeductions.some(item =>
      asNumber(item?.hours) === null || asNumber(item?.hours) < 0)) validLineHours = false;
    const reportLineDeductions = lineDeductions.length
      ? lineDeductions
      : (usesReportFallback ? reportDeductions : []);
    const detailHours = reportLineDeductions.reduce((sum, item) => sum + item.hours, 0);
    const fallbackHours = Math.max(
      positiveHours(line.deduction_time_hours),
      positiveHours(line.adjustment_minutes) / 60,
      usesReportFallback && !reportLineDeductions.length ? positiveHours(report.deduction_time) : 0
    );
    // Detailed hours and stored line hours are alternative representations
    // of the same physical deduction, not mutually exclusive sources.
    // Match the canonical backend accounting maximum; never discard a larger
    // explicit deduction when detail rows also exist.
    const deductionHours = Math.max(detailHours, fallbackHours);
    if (usesReportFallback && !reportLineDeductions.length
      && report.deduction_time !== null && report.deduction_time !== undefined
      && String(report.deduction_time).trim() !== ''
      && (asNumber(report.deduction_time) === null || asNumber(report.deduction_time) < 0)) validLineHours = false;
    // Do not silently turn malformed physical deductions into zero-hour deductions.
    for (const value of [line.deduction_time_hours, line.adjustment_minutes]) {
      if (value !== null && value !== undefined && String(value).trim() !== ''
        && (asNumber(value) === null || asNumber(value) < 0)) validLineHours = false;
    }
    if (deductionHours > machineHours) validLineHours = false;
    if (hasSavedActualHours && (savedActualHours === null || savedActualHours < 0 || savedActualHours > machineHours)) validLineHours = false;
    const workedHours = hasSavedActualHours ? (savedActualHours ?? 0) : Math.max(0, machineHours - deductionHours);

    const rawOk = asNumber(line.ok_quantity);
    const rawNg = asNumber(line.ng_quantity);
    // GC quantities are whole pieces. Never round fractional/unsafe inputs into valid output.
    if (rawOk === null || !Number.isSafeInteger(rawOk) || rawOk < 0) validLineOk = false;
    if (rawNg === null || !Number.isSafeInteger(rawNg) || rawNg < 0) validLineNg = false;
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

  // Individual valid quantities can still overflow the exact integer range
  // when multiple GC machine lines are combined.
  if (!Number.isSafeInteger(ok)) validLineOk = false;
  if (!Number.isSafeInteger(allNg)) validLineNg = false;
  const validOutput = validLineOk && validLineNg
    && Number.isSafeInteger(enteredOutput) && Number.isSafeInteger(adjustedOutput);
  if (!validLineOk) ok = null;
  if (!validLineNg) { allNg = null; countedNg = null; }
  if (!validOutput) { enteredOutput = null; adjustedOutput = null; }
  const outputPerHour = validLineHours && actualTime > 0 && validOutput ? adjustedOutput / actualTime : null;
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
    workingTime: validLineHours ? workingTime : null,
    deductionTime: validLineHours ? deductionTime : null,
    actualTime: validLineHours ? actualTime : null,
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


function isXlbvReport(report) {
  return [6,60004].includes(Number(report?.process_id)) || String(report?.process_code??'').trim().toUpperCase()==='XLBV';
}
// Workbook I/K/L mappings are unresolved; preserve saved operational snapshots.
function xlbvOperationalMetrics(report) {
  // XLBV workbook metrics are authoritative only when the approved v1
  // mapping still matches every persisted snapshot field.
  const {savedMapping}=require('./xlbvSavedSummary.cjs');
  const {project}=require('./xlbvMappingCandidate.cjs');
  const mapping=savedMapping(report);
  const projection=mapping?project(mapping,{maxReportHours:mapping.maxReportHours}):null;
  const hours=value=>{const n=asNumber(value);return n!==null&&n>=0?n:null;};
  const actualTime=hours(report.actual_time);
  const enteredOutput=mapping?mapping.output:null;
  const ok=mapping?mapping.ok:null,ng=mapping?mapping.ng:null;
  return {
    workingTime:hours(report.total_time),deductionTime:hours(report.deduction_time),
    actualTime,ok,allNg:ng,countedNg:ng,enteredOutput,
    adjustedOutput:enteredOutput,standard:mapping?mapping.hourlyRate:null,
    plannedOutput:projection?.plannedOutput??null,
    achievement:projection?.achievement??null,score:null,
    outputPerHour:actualTime>0&&enteredOutput!==null?enteredOutput/actualTime:null,
    ngRate:enteredOutput>0&&ng!==null?ng/enteredOutput:null,
    hasMachinePerformance:false,physicalOutput:null,physicalCapacity:null,
    trainingPercent:mapping?mapping.trainingFactor*100:null,
    trainingFactor:mapping?mapping.trainingFactor:null,
    trainingSnapshotAvailable:Boolean(mapping)
  };
}
module.exports = {
  isXlbvReport,
  xlbvOperationalMetrics,
  calculateGcMachineLineMetrics,
  missingGcMachineWorkerMetrics,
  calculateGcMachineLineTarget,
  calculateMaiDoTarget,
  calculateMaiDoMonthlyScore,
  DEFAULT_SETTINGS,
  asNumber,
  asInteger,
  validProcessQuantity,
  strictProcessQuantity,
  commonHourlyNg,
  quantityUnits,
  asProcessQuantity,
  normalizeTrainingPercent,
  trainingFactor,
  defectQuantity,
  machineLineHours,
  resolveSettings,
  parseJsonArray,
  hasMachineReference,
  calculateAdjustedOutput,
  parseExtraData,
  appendDeductionEntry
};
