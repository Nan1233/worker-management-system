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

function snapshotExportTimes(machineAccounting) {
  return {
    hasMachine: true,
    totalHours: positiveHours(machineAccounting.grossHours),
    actualHours: positiveHours(machineAccounting.netHours),
    deductionHours: positiveHours(machineAccounting.deductionHours),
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

function legacyMachineExportTimes(lines) {
  let totalHours = 0;
  let deductionHours = 0;
  const seenEvents = new Set();
  const deductions = [];

  for (const line of lines) {
    const eventId = Number(line.machine_event_id) || 0;
    if (eventId && seenEvents.has(eventId)) continue;
    if (eventId) seenEvents.add(eventId);

    totalHours += positiveHours(line.excel_machine_time_hours ?? line.machine_time_hours);
    const details = parseJsonArray(line.deductions_json ?? line.deductions);
    deductionHours += lineDeductionHours(line, details);
    for (const item of details) appendDeduction(deductions, item);
  }

  return {
    hasMachine: true,
    totalHours,
    deductionHours,
    actualHours: Math.max(0, totalHours - deductionHours),
    deductions: deductions.map(({ _key, ...item }) => item)
  };
}

function resolveReportExportTimes(report) {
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
  const lines = Array.isArray(report.machineLines) ? report.machineLines : [];
  if (!hasMachineReference(report, lines)) return workerExportTimes(report);

  if (report.machineAccounting && typeof report.machineAccounting === 'object') {
    return snapshotExportTimes(report.machineAccounting);
  }
  return legacyMachineExportTimes(lines);
}

module.exports = { resolveReportExportTimes };
