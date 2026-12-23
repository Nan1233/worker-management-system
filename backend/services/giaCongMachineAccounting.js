'use strict';

const { parseJsonArray } = require('./machineAccountingJson');
const { classifyGiaCongMachineSource } = require('./giaCongMachineSource');
const { calculateMachineLineDeductionHours } = require('./giaCongMachineDeductionHours');
const { appendGiaCongMachineDeductions } = require('./giaCongMachineDeductionDetails');
const { addGiaCongPhysicalMachineHours } = require('./giaCongPhysicalMachineHours');

function hasPositiveDeduction(items) {
  return items.some((item) => Math.max(0, Number(item?.hours) || 0) > 0);
}

function hasMachineDeductionTime(value) {
  return value !== null && value !== undefined && String(value).trim() !== '';
}

function isLegacySingleMachineReport(report, lines) {
  return lines.length === 1
    && String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE';
}

function hasMissingLinkedEvent(lines, events) {
  return lines.some((line) => {
    const eventId = Number(line.machine_event_id) || 0;
    return eventId > 0 && !events.has(eventId);
  });
}

// Shared physical-machine net duration contract (never worker credit).
function calculateGiaCongMachineNetHours(grossHours, deductionHours) {
  // Inconsistent physical deductions must remain unknown, not become a valid zero-hour event.
  return !hasMachineDeductionTime(grossHours) || !hasMachineDeductionTime(deductionHours) || !Number.isFinite(Number(grossHours)) || !Number.isFinite(Number(deductionHours))
    || Number(grossHours) < 0 || Number(deductionHours) < 0 || Number(deductionHours) > Number(grossHours)
    ? null : Number(grossHours) - Number(deductionHours);
}

function buildGiaCongMachineAccounting(report, physicalEventsById, context) {
  const lines = Array.isArray(report.machineLines) ? report.machineLines : [];
  // An approved GC MACHINE report without physical lines has unknown machine
  // duration, not a measured zero-hour run. Keep all physical totals unknown.
  if (!lines.length && String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE') {
    return { source: 'MACHINE_DATA_MISSING', grossHours: null,
      deductionHours: null, netHours: null, deductions: [] };
  }
  const events = physicalEventsById instanceof Map ? physicalEventsById : new Map();
  // Share event identity only within a single aggregation; old callers remain isolated.
  const seenEvents = context?.seenEvents instanceof Set ? context.seenEvents : new Set();
  const seenDeductionKeys = context?.seenDeductionKeys instanceof Set ? context.seenDeductionKeys : new Set();
  const seenLegacyDeductionKeys = new Set();
  const deductions = [];

  let grossHours = 0;
  let deductionHours = 0;
  let hasPhysicalEvent = false;
  let invalidPhysicalPair = false;

  const reportLevelDeductions = parseJsonArray(report.machineDeductions);
  const isLegacySingleMachine = isLegacySingleMachineReport(report, lines);
  const hasLineBreakdown = lines.some((line) =>
    parseJsonArray(line.deductions_json).length > 0
  );

  // Worker credit details (report.deductions / deduction_time) must never
  // override physical-machine deductions. Only explicit legacy machine fields
  // may be used when a single-machine report has no line-level breakdown.
  const safeReportFallback = isLegacySingleMachine && !hasLineBreakdown
    ? reportLevelDeductions
    : [];
  const hasLegacySingleLineDeduction = isLegacySingleMachine
    && hasMachineDeductionTime(report.machineDeductionTime)
    && !hasLineBreakdown;

  lines.forEach((line, lineIndex) => {
    const physical = addGiaCongPhysicalMachineHours({
      line,
      events,
      seenEvents,
      grossHours
    });
    const eventId = physical.eventId;
    grossHours = physical.grossHours;
    if (physical.hasPhysicalEvent) hasPhysicalEvent = true;

    const storedLineDeductions = parseJsonArray(line.deductions_json);
    // Explicit line details take precedence even if zero or invalid; never
    // hide malformed physical deductions behind a report-level fallback.
    const lineDeductions = storedLineDeductions.length
      ? storedLineDeductions
      : safeReportFallback;
    const event = eventId ? events.get(eventId) : null;
    const lineDeductionHours = eventId
      ? (!hasMachineDeductionTime(event?.physical_deduction_hours) || !Number.isFinite(Number(event.physical_deduction_hours)) || Number(event.physical_deduction_hours) < 0
        ? null : Number(event.physical_deduction_hours))
      : calculateMachineLineDeductionHours({
      line,
      lineDeductions,
      legacyMachineDeductionTime: hasLegacySingleLineDeduction
        ? report.machineDeductionTime
        : 0
    });

    // Validate each physical run independently. A valid second machine cannot
    // conceal an excessive deduction on the first machine in an aggregate.
    const physicalDuration = eventId ? event?.machine_time_hours : (line.excel_machine_time_hours ?? line.machine_time_hours);
    if (lineDeductionHours !== null && lineDeductionHours > 0 && physicalDuration != null
      && Number.isFinite(Number(physicalDuration)) && Number(physicalDuration) >= 0
      && lineDeductionHours > Number(physicalDuration)) invalidPhysicalPair = true;
    // Unknown legacy deductions must propagate, not be dropped by JS null <= 0.
    if (!eventId && lineDeductionHours !== null && lineDeductionHours <= 0) return;

    // Shared physical events contribute their hours and deductions only once.
    const deductionKey = eventId ? 'EVENT:' + eventId : 'LINE:' + (Number(line.id) || lineIndex);
    // Legacy line indexes are report-local, not globally unique.
    const deductionKeys = eventId ? seenDeductionKeys : seenLegacyDeductionKeys;
    if (deductionKeys.has(deductionKey)) return;

    deductionKeys.add(deductionKey);
    deductionHours = deductionHours === null || lineDeductionHours === null
      ? null : deductionHours + lineDeductionHours;
    if (!eventId) appendGiaCongMachineDeductions(deductions, lineDeductions);
  });

  const source = classifyGiaCongMachineSource({
    hasPhysicalEvent,
    hasMissingLinkedEvent: hasMissingLinkedEvent(lines, events),
    hasMachineLines: lines.length > 0
  });

  return {
    source,
    grossHours,
    deductionHours,
    netHours: invalidPhysicalPair ? null : calculateGiaCongMachineNetHours(grossHours, deductionHours),
    deductions
  };
}

module.exports = { buildGiaCongMachineAccounting, calculateGiaCongMachineNetHours };
