'use strict';

// Pure export-time resolution. Persisted machine snapshots take precedence;
// legacy machine lines must count shared physical events only once.
const { parseJsonArray, hasMachineReference, appendDeductionEntry } = require('../../shared/productionMetricPrimitives.cjs');

function num(value) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function positiveHours(value) {
  return Math.max(0, num(value));
}

function workerExportTimes(report) {
  return {
    hasMachine: false,
    totalHours: positiveHours(report.total_time ?? report.actual_time),
    actualHours: positiveHours(report.actual_time ?? report.total_time),
    deductionHours: positiveHours(report.deduction_time),
    deductions: Array.isArray(report.deductions) ? report.deductions : []
  };
}

function nullablePositiveHours(value) {
  if (value == null || String(value).trim() === '' || !Number.isFinite(Number(value)) || Number(value) < 0) return null;
  return Number(value);
}

function snapshotExportTimes(machineAccounting, preserveUnknown = false) {
  return {
    hasMachine: true,
    totalHours: preserveUnknown ? nullablePositiveHours(machineAccounting.grossHours) : positiveHours(machineAccounting.grossHours),
    actualHours: preserveUnknown ? nullablePositiveHours(machineAccounting.netHours) : positiveHours(machineAccounting.netHours),
    deductionHours: preserveUnknown ? nullablePositiveHours(machineAccounting.deductionHours) : positiveHours(machineAccounting.deductionHours),
    deductions: Array.isArray(machineAccounting.deductions) ? machineAccounting.deductions : []
  };
}

function appendDeduction(deductions, item) {
  const hours = positiveHours(item.hours);
  if (!hours) return;
  const id = Number(item.deduction_type_id ?? item.id) || 0;
  const code = String(item.deduction_code ?? item.deduction_type_code ?? item.code ?? '').trim();
  const name = String(item.deduction_name ?? item.name ?? '').trim();
  appendDeductionEntry(deductions, id, code, name, hours);
}

function lineDeductionHours(line, details) {
  const detailsTotal = details.reduce((total, item) => total + positiveHours(item.hours), 0);
  return Math.max(
    0,
    detailsTotal,
    num(line.deduction_time_hours),
    num(line.adjustment_minutes) / 60
  );
}

function legacyMachineExportTimes(lines, preserveMissingEvents = false) {
  let totalHours = 0;
  let deductionHours = 0;
  const seenEvents = new Set();
  const deductions = [];

  for (const line of lines) {
    const eventId = Number(line.machine_event_id) || 0;
    if (eventId && seenEvents.has(eventId)) continue;
    if (eventId) seenEvents.add(eventId);

    // A linked physical event with no event duration is unknown. Never use
    // the worker's participation hours as a substitute for physical machine time.
    if (preserveMissingEvents && eventId && line.excel_machine_time_hours == null) totalHours = null;
    else if (totalHours !== null) totalHours += positiveHours(line.excel_machine_time_hours ?? line.machine_time_hours);
    const details = parseJsonArray(line.deductions_json ?? line.deductions);
    deductionHours += lineDeductionHours(line, details);
    for (const item of details) appendDeduction(deductions, item);
  }

  return {
    hasMachine: true,
    totalHours,
    deductionHours,
    actualHours: totalHours === null ? null : Math.max(0, totalHours - deductionHours),
    deductions: deductions.map(({ _key, ...item }) => item)
  };
}

function resolveReportExportTimes(report) {
  // Approved MAI/DO worker net-time must match the monthly worker summary.
  // Missing W is unknown, not total-time or physical event hours. The saved
  // zero-parent legacy MACHINE case alone permits V - E as in the monthly KPI.
  const process = String(report.process_code || '').trim().toUpperCase();
  if (['MAI','DO'].includes(process) && String(report.status || '').trim().toLowerCase() === 'approved') {
    const lines = Array.isArray(report.machineLines) ? report.machineLines : [];
    const physical = hasMachineReference(report, lines)
      || Number((report.machinePerformance || report.machine_performance)?.machine_count || 0) > 0;
    const gross = nullablePositiveHours(report.total_time);
    const deduction = nullablePositiveHours(report.deduction_time);
    const storedNet = nullablePositiveHours(report.actual_time);
    const net = physical && storedNet === 0 && gross !== null && deduction !== null
      && gross >= deduction ? gross - deduction : storedNet;
    return { hasMachine: physical, totalHours: gross, actualHours: net,
      deductionHours: deduction, deductions: Array.isArray(report.deductions) ? report.deductions : [] };
  }
  // Approved inspection worker hours are saved report facts, not physical
  // machine event hours prepared for a different Excel accounting layer.
  if (['K1','K2'].includes(process) && String(report.status || '').trim().toLowerCase() === 'approved') {
    return { hasMachine: hasMachineReference(report, Array.isArray(report.machineLines) ? report.machineLines : []),
      totalHours: nullablePositiveHours(report.total_time),
      actualHours: nullablePositiveHours(report.actual_time),
      deductionHours: nullablePositiveHours(report.deduction_time),
      deductions: Array.isArray(report.deductions) ? report.deductions : [] };
  }
  // CVK is non-product worker time; missing saved hours are not zero or machine time.
  if (process === 'CVK' || [30002,60006].includes(Number(report.process_id))) {
    return { hasMachine: false, totalHours: nullablePositiveHours(report.total_time),
      actualHours: nullablePositiveHours(report.actual_time), deductionHours: nullablePositiveHours(report.deduction_time),
      deductions: Array.isArray(report.deductions) ? report.deductions : [] };
  }
  // Explicit K2 stores W independently of E; never derive W as V minus E.
  if ((Number(report.process_id) === 5 || String(report.process_code || '').trim().toUpperCase() === 'K2') && require('../../shared/inspectionK2Workbook.cjs').shortageHours(report.extra_data).present) {
    return { ...workerExportTimes(report), hasMachine: hasMachineReference(report, Array.isArray(report.machineLines) ? report.machineLines : []) };
  }
  if (Number(report.process_id) === 9 || String(report.process_code || '').trim().toUpperCase() === 'SX3') {
    const {asNumber}=require('../../shared/productionMetricPrimitives.cjs');
    const hours=value=>{const n=asNumber(value);return n!==null&&n>=0?n:null;};
    return {...workerExportTimes(report),totalHours:hours(report.total_time),actualHours:hours(report.actual_time),deductionHours:hours(report.deduction_time)};
  }
  // CAN/EP approved exports must preserve missing worker-time snapshots.
  if (['CAN','EP'].includes(String(report.process_code || '').trim().toUpperCase()) || [7,8,60002,60003].includes(Number(report.process_id))) {
    const { asNumber } = require('../../shared/productionMetricPrimitives.cjs');
    const hours = value => { const n = asNumber(value); return n !== null && n >= 0 ? n : null; };
    return { ...workerExportTimes(report), totalHours: hours(report.total_time), actualHours: hours(report.actual_time), deductionHours: hours(report.deduction_time), hasMachine: hasMachineReference(report, Array.isArray(report.machineLines) ? report.machineLines : []) };
  }
  // GC PRODUCT is a worker snapshot, even if auxiliary machine references
  // exist. Do not let physical machine duration replace approved worker time.
  if (process === 'GC' && String(report.operation_mode || '').trim().toUpperCase() !== 'MACHINE') {
    return { hasMachine: false,
      totalHours: nullablePositiveHours(report.total_time),
      actualHours: nullablePositiveHours(report.actual_time),
      deductionHours: nullablePositiveHours(report.deduction_time),
      deductions: Array.isArray(report.deductions) ? report.deductions : [] };
  }
  const lines = Array.isArray(report.machineLines) ? report.machineLines : [];
  const gcMachine = (String(report.process_code || '').trim().toUpperCase() === 'GC' || Number(report.process_id) === 1)
    && String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE';
  if (!hasMachineReference(report, lines)) return workerExportTimes(report);

  if (report.machineAccounting && typeof report.machineAccounting === 'object') {
    return snapshotExportTimes(report.machineAccounting, gcMachine);
  }
  // A legacy GC MACHINE report without lines has no provable physical duration.
  // Returning zero here would silently invent an actual 0-hour machine operation.
  if (gcMachine && !lines.length) return { hasMachine: true, totalHours: null, actualHours: null, deductionHours: null, deductions: [] };
  return legacyMachineExportTimes(lines, gcMachine);
}

module.exports = { resolveReportExportTimes };
