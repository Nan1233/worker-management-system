'use strict';

const { parseExcelDetailArray } = require('./excelDetailArray');

// Pure row model for the Gia công "Báo cáo công nhân" sheet (04_CAT_LONG layout).
//
// One Excel row per machine line; reports without machine lines (manual work)
// produce one row. Report-level deduction details/totals are used only as a safe
// fallback when there is exactly one machine line, never copied across machines.

const { trainingFactor } = require('../utils/trainingPercent');
const { asNumber, calculateGcMachineLineTarget } = require('../../shared/productionMetricPrimitives.cjs');

// Immutable snapshots take precedence; preserve the existing legacy export fallback.
const reportTrainingFactor = report => trainingFactor(report.training_percent_snapshot ?? report.training_percent);
// GC saved worker quantities are whole pieces; fractional/unknown values are invalid, not rounded.
const nullableQuantity = value => { const n = asNumber(value); return n === null || !Number.isSafeInteger(n) || n < 0 ? null : n; };

const toNumber = (value) => {
  const number = Number(String(value ?? 0).replace(/,/g, '').trim());
  return Number.isFinite(number) ? number : 0;
};
const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

const parseArray = parseExcelDetailArray;

const normalizeDeductions = (items) => parseArray(items)
  .map((item) => ({
    deduction_type_id: Number(item?.deduction_type_id ?? item?.id) || undefined,
    deduction_code: String(item?.deduction_code ?? item?.deduction_type_code ?? item?.code ?? '').trim(),
    deduction_name: String(item?.deduction_name ?? item?.name ?? '').trim(),
    hours: Math.max(0, toNumber(item?.hours))
  }))
  .filter((item) => item.hours > 0);

const normalizeDefects = (items) => parseArray(items)
  .map((item) => ({
    defect_type_id: Number(item?.defect_type_id ?? item?.id) || undefined,
    defect_code: String(item?.defect_code ?? item?.code ?? '').trim(),
    defect_name: String(item?.defect_name ?? item?.name ?? '').trim(),
    quantity: Math.max(0, toNumber(item?.quantity))
  }))
  .filter((item) => item.quantity > 0);

const sum = (items, key) => items.reduce((total, item) => total + item[key], 0);

const baseOf = (report) => ({
  reportId: report.id,
  workerCode: report.worker_code ?? '',
  workerName: report.full_name || report.worker_name || '',
  shift: report.shift || ''
});

function machineLineRow(report, line, reportLevelDeductions = [], allowReportTotalFallback = false) {
  const lineDeductions = normalizeDeductions(line.deductions_json);
  // Approved reports created through legacy/import flows may persist details only
  // at report level. They are safe to reuse only when this report has exactly one
  // machine line; copying them to multiple lines would duplicate worker deductions.
  const deductions = lineDeductions.length ? lineDeductions : normalizeDeductions(reportLevelDeductions);
  const warnings = [];
  const itemHours = sum(deductions, 'hours');
  const fallbackHours = Math.max(
    toNumber(line.deduction_time_hours),
    toNumber(line.adjustment_minutes) / 60,
    allowReportTotalFallback ? toNumber(report.deduction_time) : 0
  );
  // The per-type breakdown is the source of H:W. Hours that exist only as an
  // unexplained total are still deducted (F + G keeps adding up) but are reported.
  const deductionHours = deductions.length ? itemHours : fallbackHours;
  if (deductions.length && fallbackHours - itemHours > 0.01) warnings.push('DEDUCTION_TOTAL_EXCEEDS_BREAKDOWN');
  if (!deductions.length && fallbackHours > 0) warnings.push('DEDUCTION_WITHOUT_BREAKDOWN');

  const hasPhysicalEvent = Number(line.machine_event_id) > 0;
  const physicalMachineHours = hasPhysicalEvent
    ? (line.excel_machine_time_hours == null ? null : Math.max(0, toNumber(line.excel_machine_time_hours)))
    : Math.max(0, toNumber(line.machine_time_hours));
  // Worker rows use canonical participation time. Physical event time is
  // stored once per event and must not replace or multiply worker credit.
  const hasWorkerHours = line.machine_time_hours !== null && line.machine_time_hours !== undefined && String(line.machine_time_hours).trim() !== '' && Number.isFinite(Number(line.machine_time_hours)) && Number(line.machine_time_hours) >= 0;
  const machineHours = hasWorkerHours ? Number(line.machine_time_hours) : null;
  if (!hasWorkerHours) warnings.push('WORKER_PARTICIPATION_HOURS_MISSING');
  if (hasPhysicalEvent && (physicalMachineHours === null || physicalMachineHours <= 0)) warnings.push('PHYSICAL_MACHINE_EVENT_TIME_MISSING');
  const workedHours = machineHours === null || deductionHours > machineHours ? null : Math.max(0, machineHours - deductionHours);
  if (machineHours !== null && deductionHours > machineHours) warnings.push('WORKER_DEDUCTION_EXCEEDS_PARTICIPATION');
  const lineStandard = asNumber(line.standard_output);
  if (lineStandard === null || lineStandard < 0) warnings.push('MACHINE_LINE_STANDARD_UNAVAILABLE');
  const ok = nullableQuantity(line.ok_quantity);
  const ng = nullableQuantity(line.ng_quantity);
  const defects = normalizeDefects(line.defects ?? line.defects_json);
  if (ng > 0 && sum(defects, 'quantity') !== ng) warnings.push('DEFECT_TOTAL_DIFFERS_FROM_NG');

  return {
    ...baseOf(report),
    source: 'MACHINE_LINE',
    machine: String(line.machine_code ?? '').trim(),
    product: String(line.product_code ?? '').trim(),
    totalHours: machineHours === null ? null : round2(machineHours),
    workedHours: workedHours === null ? null : round2(workedHours),
    deductionHours: round2(deductionHours),
    standard: workedHours === null || lineStandard === null || lineStandard < 0 ? null : calculateGcMachineLineTarget(lineStandard, workedHours, reportTrainingFactor(report)),
    ok, ng, tt: ok === null || ng === null ? null : ok + ng,
    deductions, defects, warnings
  };
}

function manualRow(report) {
  const deductions = normalizeDeductions(report.deductions);
  const warnings = [];
  const itemHours = sum(deductions, 'hours');
  const totalDeduction = toNumber(report.deduction_time);
  const deductionHours = deductions.length ? itemHours : totalDeduction;
  if (!deductions.length && totalDeduction > 0) warnings.push('DEDUCTION_WITHOUT_BREAKDOWN');
  const totalHours = Math.max(0, toNumber(report.total_time));
  const hasActual = report.actual_time !== null && report.actual_time !== undefined && String(report.actual_time).trim() !== '';
  const workedHours = Math.max(0, hasActual ? toNumber(report.actual_time) : totalHours - deductionHours);
  const ok = Math.max(0, Math.round(toNumber(report.tt_ok)));
  const ng = Math.max(0, Math.round(toNumber(report.tt_ng)));
  const defects = normalizeDefects(report.defects);
  if (ng > 0 && sum(defects, 'quantity') !== ng) warnings.push('DEFECT_TOTAL_DIFFERS_FROM_NG');
  return {
    ...baseOf(report),
    source: 'MANUAL',
    machine: String(report.machine_no ?? '').trim(),
    product: String(report.product_name ?? '').trim(),
    totalHours: round2(totalHours),
    workedHours: round2(workedHours),
    deductionHours: round2(deductionHours),
    standard: Math.round(Math.max(0, toNumber(report.standard_output)) * workedHours * reportTrainingFactor(report)),
    ok, ng, tt: ok + ng,
    deductions, defects, warnings
  };
}

const lineOrder = (left, right) =>
  toNumber(left.sort_order) - toNumber(right.sort_order)
  || toNumber(left.id) - toNumber(right.id);

function hasMachineReference(report) {
  const mode = String(report.operation_mode || '').trim().toUpperCase();
  return mode === 'MACHINE'
    || (!mode && [report.machine_no, report.machine_code, report.machine]
      .some((value) => String(value ?? '').trim() !== ''));
}

function hasUnallocatedReportDeductions(report) {
  return normalizeDeductions(report.deductions).length > 0
    || toNumber(report.deduction_time) > 0;
}

function missingMachineRow(report) {
  const row = manualRow(report);
  return {
    ...row,
    source: 'MACHINE_DATA_MISSING',
    totalHours: null,
    workedHours: null,
    deductionHours: null,
    standard: null,
    deductions: [],
    warnings: [...row.warnings, 'MACHINE_TIME_UNAVAILABLE_NO_MACHINE_LINES']
  };
}

/** All Excel rows of one approved GC report, in line order. */
function buildGcWorkerRows(report) {
  const lines = (Array.isArray(report.machineLines) ? report.machineLines : []).slice().sort(lineOrder);
  if (lines.length === 0) {
    return [hasMachineReference(report) ? missingMachineRow(report) : manualRow(report)];
  }

  const hasLineBreakdown = lines.some(
    (line) => normalizeDeductions(line.deductions_json).length > 0
  );
  const singleMachineLine = lines.length === 1;
  const safeReportFallback = singleMachineLine && !hasLineBreakdown
    ? normalizeDeductions(report.deductions)
    : [];
  const warnAboutUnallocatedDeductions = !singleMachineLine
    && !hasLineBreakdown
    && hasUnallocatedReportDeductions(report);

  return lines.map((line, index) => {
    const row = machineLineRow(report, line, safeReportFallback, singleMachineLine);
    if (index === 0 && warnAboutUnallocatedDeductions) {
      row.warnings.push('REPORT_DEDUCTIONS_NOT_ALLOCATED_TO_MULTIPLE_MACHINE_LINES');
    }
    return row;
  });
}

module.exports = { buildGcWorkerRows, parseArray, round2 };
