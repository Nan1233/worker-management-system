'use strict';

const { normalizeLabel } = require('./excelTemplateContractService');
const { parseJsonArray } = require('./machineAccountingJson');

function num(value) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function isGiaCongProcess(report) {
  return String(report.process_code || '').trim().toUpperCase() === 'GC'
    || normalizeLabel(report.process_name || '') === normalizeLabel('Gia công');
}

function compareMachineLines(left, right) {
  return num(left.sort_order) - num(right.sort_order)
    || num(left.id) - num(right.id);
}

// Unlike the generic permissive JSON parser, saved physical deductions must
// fail closed when the explicit stored detail is malformed or non-array.
function parseGcDeductionDetails(raw) {
  if (raw == null || raw === '') return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return null;
  try { const value = JSON.parse(raw); return Array.isArray(value) ? value : null; }
  catch (_) { return null; }
}
function gcLineDeductionDetails(line) {
  // Validate both persisted representations, even when the other is present.
  // The monthly GC calculation uses the explicit array first when nonempty.
  const direct = parseGcDeductionDetails(line.deductions);
  const stored = parseGcDeductionDetails(line.deductions_json);
  if (direct === null || stored === null) return null;
  return direct.length ? direct : stored;
}

function normalizedLineDeductions(line) {
  return (gcLineDeductionDetails(line) || [])
    .map((item) => ({
      deduction_type_id: Number(item?.deduction_type_id ?? item?.id) || undefined,
      deduction_code: String(item?.deduction_code ?? item?.deduction_type_code ?? item?.code ?? '').trim(),
      deduction_name: String(item?.deduction_name ?? item?.name ?? '').trim(),
      hours: Math.max(0, num(item?.hours))
    }))
    .filter((item) => item.hours > 0);
}

function exportTimesForMachineLine(line, deductions) {
  const detailHours = deductions.reduce((sum, item) => sum + item.hours, 0);
  const direct = line.deduction_time_hours;
  const minutes = line.adjustment_minutes;
  const valid = value => value == null || value === '' ? 0
    : Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
  const stored = valid(direct);
  const adjusted = valid(minutes);
  const rawDetails = gcLineDeductionDetails(line);
  const invalidDetails = rawDetails === null || rawDetails.some(item =>
    item?.hours == null || String(item.hours).trim() === ''
    || !Number.isFinite(Number(item.hours)) || Number(item.hours) < 0);
  // The GC monthly line plan requires a recorded deduction basis. An empty
  // detail array plus missing direct/adjustment values is not evidence of 0.
  const missingBasis = !invalidDetails && detailHours === 0
    && (direct == null || direct === '') && (minutes == null || minutes === '');
  const deductionHours = stored === null || adjusted === null || invalidDetails || missingBasis
    ? null : Math.max(detailHours, stored, adjusted / 60);

  // Each row is a worker-machine pair. Never substitute the shared physical
  // event duration for this worker's participation time.
  const rawHours=line.machine_time_hours;
  const totalHours=rawHours == null || String(rawHours).trim()==='' || !Number.isFinite(Number(rawHours)) || Number(rawHours)<0
    ? null : Number(rawHours);
  const actualHours=totalHours===null || deductionHours===null || deductionHours>totalHours
    ? null : Math.max(0,totalHours-deductionHours);
  return {
    hasMachine: true,
    totalHours,
    actualHours,
    deductionHours,
    deductions
  };
}

function physicalDeductionHours(event) {
  const value = event?.physical_deduction_hours;
  if (value == null || String(value).trim() === '') return null;
  const hours = Number(value);
  return Number.isFinite(hours) && hours >= 0 ? hours : null;
}

function expandedMachineReport(report, line, eventsById) {
  const deductions = normalizedLineDeductions(line);
  // The monthly GC worker summary uses the approved saved training snapshot.
  // A machine line must not inherit a current worker profile percentage.
  const savedTraining = report.training_percent_snapshot;
  const validTraining = savedTraining != null && String(savedTraining).trim() !== ''
    && Number.isFinite(Number(savedTraining)) && Number(savedTraining) >= 0
    && Number(savedTraining) <= 100 ? Number(savedTraining) : null;
  const validQuantity = value => value == null || String(value).trim()==='' || !Number.isFinite(Number(value)) || Number(value)<0
    ? null : Number(value);
  const ok = validQuantity(line.ok_quantity);
  const ng = validQuantity(line.ng_quantity);

  return {
    ...report,
    training_percent_snapshot: validTraining,
    machine_no: String(line.machine_code ?? '').trim(),
    product_name: String(line.product_code ?? '').trim(),
    standard_output: line.standard_output == null || String(line.standard_output).trim()==='' || !Number.isFinite(Number(line.standard_output)) || Number(line.standard_output)<0
      ? null : Number(line.standard_output),
    // Linked event output is a shared physical-machine fact. It has no
    // approved per-worker allocation, so do not credit the same OK/NG to
    // every worker's Excel row (GC Monthly uses the same null contract).
    tt_ok: Number(line.machine_event_id) > 0 ? null : ok,
    tt_ng: Number(line.machine_event_id) > 0 ? null : ng,
    actual_output: Number(line.machine_event_id) > 0 || ok === null || ng === null
      ? null : ok + ng,
    defects: parseJsonArray(line.defects ?? line.defects_json),
    machineLines: [],
    // Parent accounting is retained as provenance, not a per-line additive total.
    machineAccounting: report.machineAccounting ?? null,
    _gcParentAccounting: true,
    _gcMachineEventId: line.machine_event_id ?? null,
    _gcUnallocatedPhysicalOutput: Number(line.machine_event_id) > 0,
    _gcPhysicalHours: line.machine_event_id != null ? (line.excel_machine_time_hours ?? null) : null,
    // Physical deductions are event facts, never worker participation deductions.
    _gcPhysicalDeductionHours: Number(line.machine_event_id) > 0
      ? physicalDeductionHours(eventsById.get(Number(line.machine_event_id))) : null,
    excelExportTimes: exportTimesForMachineLine(line, deductions),
    _gcMachineLineId: line.id ?? null
  };
}

function expandGiaCongMachineLines(reports) {
  const expanded = [];

  const physicalEvents = Array.isArray(reports?.physicalMachineEvents)
    ? reports.physicalMachineEvents : [];
  const sharedEventsById = new Map(physicalEvents.map(event => [Number(event.id), event]));

  for (const report of reports || []) {
    const lines = Array.isArray(report.machineLines) ? report.machineLines.slice() : [];

    // Only GC MACHINE has per-worker machine lines to expand. GC PRODUCT
    // remains an approved parent worker report even if it carries auxiliary
    // machine references; expanding those would duplicate its worker output.
    const gcMachine = isGiaCongProcess(report)
      && String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE';
    if (!gcMachine || lines.length === 0) {
      // Missing GC MACHINE worker lines must not adopt parent/physical totals.
      const missingGcMachine = gcMachine;
      expanded.push(missingGcMachine ? {
        ...report, _gcMachineLineMissing: true,
        excelExportTimes: { hasMachine: true, totalHours: null, actualHours: null,
          deductionHours: null, deductions: [] }
      } : report);
      continue;
    }

    const eventsById = new Map(sharedEventsById);
    for (const event of Array.isArray(report.eventLines) ? report.eventLines : []) {
      const id = Number(event.id);
      if (Number.isSafeInteger(id) && id > 0) eventsById.set(id, event);
    }
    lines.sort(compareMachineLines);
    for (const line of lines) {
      expanded.push(expandedMachineReport(report, line, eventsById));
    }
  }

  return expanded;
}

module.exports = { expandGiaCongMachineLines };
