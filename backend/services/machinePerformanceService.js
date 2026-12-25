"use strict";

const { parseJsonArray: parseDefects } = require('./machineAccountingJson');

const safeNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};


const aggregateMachineDefects = (lines = []) => {
  const merged = new Map();
  for (const line of lines) {
    for (const defect of parseDefects(line?.defects ?? line?.defects_json)) {
      const quantity = Math.max(0, safeNumber(defect?.quantity));
      if (quantity <= 0) continue;
      const defectTypeId = Number(defect?.defect_type_id || defect?.id) || null;
      const code = String(defect?.defect_code || defect?.code || "").trim();
      const name = String(defect?.defect_name || defect?.name || "").trim();
      const key = defectTypeId ? `ID:${defectTypeId}` : code ? `CODE:${code}` : name ? `NAME:${name}` : null;
      if (!key) continue;
      const existing = merged.get(key);
      if (existing) existing.quantity += quantity;
      else merged.set(key, { defect_type_id: defectTypeId, defect_code: code || null, defect_name: name || null, quantity });
    }
  }
  return [...merged.values()];
};

const calculateMachineLinePerformance = (line = {}, can = false, isMai = false) => {
  const ok = Math.max(0, safeNumber(line.ok_quantity));
  // Production quantity is authoritative from the saved report line.
  // Defect detail is a breakdown and must never rewrite the saved NG total.
  const defects = parseDefects(line.defects ?? line.defects_json);
  const ng = Math.max(0, safeNumber(line.ng_quantity));
  const countedNg = ng;
  const physicalOutput = can === true ? (Math.round(ok * 100) + Math.round(ng * 100)) / 100 : ok + ng;
  const countedOutput = can === true ? physicalOutput : ok + countedNg;
  const machineHours = Math.max(0, safeNumber(line.machine_time_hours));
  const standardOutput = Math.max(0, safeNumber(line.standard_output));
  const nullableNumber = value => (typeof value === 'number' || typeof value === 'string') && String(value).trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
  const savedMaximum = nullableNumber(line.maximum_output);
  const runHours = nullableNumber(line.actual_time_hours);
  const runStandard = nullableNumber(line.standard_output);
  const maximumOutput = isMai ? savedMaximum ?? (runHours === null || runStandard === null ? null : runStandard * runHours)
    : Math.max(0, safeNumber(line.maximum_output)) || standardOutput * machineHours;
  const runHoursStatus = isMai && runHours === null ? 'MISSING_RUN_HOURS' : null;
  const earnedStandardHours = standardOutput > 0 ? countedOutput / standardOutput : 0;

  return {
    ...line,
    defects,
    ok_quantity: ok,
    ng_quantity: ng,
    counted_ng_quantity: countedNg,
    physical_output: physicalOutput,
    counted_output: countedOutput,
    maximum_output: maximumOutput,
    earned_standard_hours: earnedStandardHours,
    machine_efficiency_percent: maximumOutput === null ? null : maximumOutput > 0 ? (countedOutput / maximumOutput) * 100 : 0,
    runHoursStatus,
    ok_rate_percent: physicalOutput > 0 ? (ok / physicalOutput) * 100 : 0,
    ng_rate_percent: physicalOutput > 0 ? (ng / physicalOutput) * 100 : 0,
  };
};

const calculateManualPerformance = (report = {}) => {
  const ok = Math.max(0, safeNumber(report.tt_ok));
  const ng = Math.max(0, safeNumber(report.tt_ng));
  const physicalOutput = ok + ng;
  const countedOutput = Math.max(0, safeNumber(report.actual_output)) || physicalOutput;
  const standardOutput = Math.max(0, safeNumber(report.standard_output));
  const actualWorkerHours = Math.max(0, safeNumber(report.actual_time));
  const maximumOutput = standardOutput * actualWorkerHours;
  const earnedStandardHours = standardOutput > 0 ? countedOutput / standardOutput : 0;

  return {
    performanceMode: "MANUAL",
    machine_lines: [],
    manualPerformance: {
      product_code: String(report.product_name || "").trim() || null,
      standard_source: "PRODUCT",
      standard_output: standardOutput,
      total_ok: ok,
      total_ng: ng,
      physical_output: physicalOutput,
      counted_output: countedOutput,
      maximum_output: maximumOutput,
      efficiency_percent: maximumOutput > 0 ? (countedOutput / maximumOutput) * 100 : 0,
      ok_rate_percent: physicalOutput > 0 ? (ok / physicalOutput) * 100 : 0,
      ng_rate_percent: physicalOutput > 0 ? (ng / physicalOutput) * 100 : 0,
    },
    machinePerformance: null,
    workerPerformance: {
      actual_worker_hours: actualWorkerHours,
      earned_standard_hours: earnedStandardHours,
      efficiency_percent: actualWorkerHours === null ? null : actualWorkerHours > 0 ? (earnedStandardHours / actualWorkerHours) * 100 : 0,
    },
  };
};

const nullableHours = value => value == null || value === '' || !Number.isFinite(Number(value)) || Number(value)<0 ? null : Number(value);
const netHours = (gross, deduction) => {
  const g = nullableHours(gross), d = nullableHours(deduction);
  // An impossible stored deduction is incomplete accounting, never zero worked hours.
  return g === null || d === null || d > g ? null : g - d;
};
// Physical production is event-scoped, never the sum of worker participation lines.
// This separate projection does not rewrite worker-credit or legacy line metrics.
const calculateGcPhysicalEventOutput = (machineLines = [], physicalEvents = new Map(), context) => {
  const lines = Array.isArray(machineLines) ? machineLines : [];
  const events = physicalEvents instanceof Map ? physicalEvents : new Map();
  const seen = context?.seenEvents instanceof Set ? context.seenEvents : new Set();
  let totalOk = 0, totalNg = 0, totalOutput = 0, eventCount = 0;
  // Commit event identity only after every new event in this batch validates.
  // Otherwise an invalid second event would suppress a valid first event on retry.
  const pendingIds = new Set();
  for (const line of lines) {
    const rawId = line?.machine_event_id;
    // A present but malformed link is broken physical provenance, not legacy
    // unlinked production. Do not silently turn it into a zero-event batch.
    if (rawId == null || String(rawId).trim() === '') continue;
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return { total_ok: null, total_ng: null, total_output: null, event_count: null };
    }
    if (seen.has(id) || pendingIds.has(id)) continue;
    const event = events.get(id);
    if (!event || String(event.status || '').toLowerCase() !== 'approved') {
      return { total_ok: null, total_ng: null, total_output: null, event_count: null };
    }
    // SQL NULL and empty strings are unknown, not legitimate zero production.
    if ([event.physical_ok_quantity, event.physical_ng_quantity, event.physical_total_output]
      .some(value => value == null || String(value).trim() === '')) {
      return { total_ok: null, total_ng: null, total_output: null, event_count: null };
    }
    const ok = Number(event.physical_ok_quantity);
    const ng = Number(event.physical_ng_quantity);
    const output = Number(event.physical_total_output);
    if (![ok, ng, output].every(v => Number.isSafeInteger(v) && v >= 0)
      || !Number.isSafeInteger(ok + ng) || ok + ng !== output
      || !Number.isSafeInteger(totalOk + ok)
      || !Number.isSafeInteger(totalNg + ng)
      || !Number.isSafeInteger(totalOutput + output)) {
      return { total_ok: null, total_ng: null, total_output: null, event_count: null };
    }
    pendingIds.add(id);
    totalOk += ok; totalNg += ng; totalOutput += output; eventCount += 1;
  }
  for (const id of pendingIds) seen.add(id);
  return { total_ok: totalOk, total_ng: totalNg, total_output: totalOutput, event_count: eventCount };
};

const calculateReportPerformance = ({ report = {}, machineLines = [], physicalEvents = new Map() } = {}) => {
  const rawLines = Array.isArray(machineLines) ? machineLines : [];
  const mode = String(report.operation_mode || "").trim().toUpperCase();
  let extra = report.extra_data;
  if (typeof extra === 'string') { try { extra = JSON.parse(extra); } catch { extra = null; } }
  const gcMachine = mode === 'MACHINE' && (String(report.process_code || '').trim().toUpperCase() === 'GC' || Number(report.process_id) === 1);
  const authoritativeGC = gcMachine && (Boolean(extra?.gc_group_request_id) || rawLines.some(line => Number(line.machine_event_id) > 0));
  const isMai = String(report.process_code || '').trim().toUpperCase() === 'MAI' || (!String(report.process_code || '').trim() && Number(report.process_id) === 2);
  const maiMachine = isMai && mode === 'MACHINE';
  if (mode === "MANUAL" || (!gcMachine && !maiMachine && rawLines.length === 0)) return calculateManualPerformance(report);

  const can = Number(report.process_id) === 8 || String(report.process_code || '').toUpperCase() === 'CAN';
  const seen = new Set();
  const lines = rawLines.map(line => {
    const result = calculateMachineLinePerformance(line, can, isMai);
    if (!authoritativeGC) return result;
    const id = Number(line.machine_event_id);
    const event = physicalEvents.get(id);
    const hours = id > 0 ? netHours(event?.machine_time_hours, event?.physical_deduction_hours) : null;
    const duplicate = id > 0 && seen.has(id);
    if (id > 0) seen.add(id);
    const physicalHours = duplicate ? 0 : hours;
    const savedMaximum = event?.maximum_output;
    const validMaximum = savedMaximum != null && String(savedMaximum).trim() !== '' && Number.isFinite(Number(savedMaximum)) && Number(savedMaximum) >= 0;
    const maximum = physicalHours === null || !validMaximum ? null : duplicate ? 0 : Number(savedMaximum);
    // Keep the original participation hours on the line.
    return { ...result, physical_machine_hours: physicalHours, maximum_output: maximum,
      machine_efficiency_percent: maximum === null ? null : maximum > 0 ? result.counted_output / maximum * 100 : 0 };
  });
  const machineCount = lines.length;
  let totalOk = 0;
  let totalNg = 0;
  let physicalOutput = 0;
  let countedOutput = 0;
  let maximumOutput = 0;
  let earnedStandardHours = 0;
  let totalMachineHours = 0;
  for (const line of lines) {
    totalOk += line.ok_quantity;
    totalNg += line.ng_quantity;
    physicalOutput += line.physical_output;
    countedOutput += line.counted_output;
    maximumOutput = maximumOutput === null || line.maximum_output === null ? null : maximumOutput + line.maximum_output;
    earnedStandardHours += line.earned_standard_hours;
    const hours = authoritativeGC ? line.physical_machine_hours : Math.max(0, safeNumber(line.machine_time_hours));
    totalMachineHours = totalMachineHours === null || hours === null ? null : totalMachineHours + hours;
  }
  // Worker attendance is independent of machine hours, including historical GC rows without group data.
  const reportedActualHours = Math.max(0, safeNumber(report.actual_time));
  const actualWorkerHours = gcMachine ? netHours(report.worker_group_total_hours, report.worker_group_deduction_hours) : reportedActualHours > 0 ? reportedActualHours : totalMachineHours;
  if ((gcMachine || maiMachine) && !lines.length) { totalMachineHours = null; maximumOutput = null; }
  const machineDefects = aggregateMachineDefects(lines);

  return {
    performanceMode: "MACHINE",
    machine_lines: lines,
    machine_defects: machineDefects,
    manualPerformance: null,
    machinePerformance: {
      machine_count: machineCount,
      runHoursStatus: maiMachine && (!lines.length || lines.some(line => line.runHoursStatus === 'MISSING_RUN_HOURS')) ? 'MISSING_RUN_HOURS' : null,
      total_machine_hours: totalMachineHours,
      total_ok: gcMachine && !lines.length ? null : totalOk,
      total_ng: gcMachine && !lines.length ? null : totalNg,
      physical_output: gcMachine && !lines.length ? null : physicalOutput,
      counted_output: gcMachine && !lines.length ? null : countedOutput,
      maximum_output: maximumOutput,
      efficiency_percent: gcMachine && !lines.length || maximumOutput === null ? null : maximumOutput > 0 ? (countedOutput / maximumOutput) * 100 : 0,
      ok_rate_percent: gcMachine && !lines.length ? null : physicalOutput > 0 ? (totalOk / physicalOutput) * 100 : 0,
      ng_rate_percent: gcMachine && !lines.length ? null : physicalOutput > 0 ? (totalNg / physicalOutput) * 100 : 0,
    },
    workerPerformance: {
      actual_worker_hours: actualWorkerHours,
      earned_standard_hours: earnedStandardHours,
      efficiency_percent: actualWorkerHours === null ? null : actualWorkerHours > 0 ? (earnedStandardHours / actualWorkerHours) * 100 : 0,
    },
  };
};

module.exports = { parseDefects, calculateMachineLinePerformance, calculateManualPerformance, calculateReportPerformance, calculateGcPhysicalEventOutput };
