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

const calculateMachineLinePerformance = (line = {}) => {
  const ok = Math.max(0, safeNumber(line.ok_quantity));
  // Production quantity is authoritative from the saved report line.
  // Defect detail is a breakdown and must never rewrite the saved NG total.
  const defects = parseDefects(line.defects ?? line.defects_json);
  const ng = Math.max(0, safeNumber(line.ng_quantity));
  const countedNg = ng;
  const physicalOutput = ok + ng;
  const countedOutput = ok + countedNg;
  const machineHours = Math.max(0, safeNumber(line.machine_time_hours));
  const standardOutput = Math.max(0, safeNumber(line.standard_output));
  const maximumOutput = Math.max(0, safeNumber(line.maximum_output)) || standardOutput * machineHours;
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
    machine_efficiency_percent: maximumOutput > 0 ? (countedOutput / maximumOutput) * 100 : 0,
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
      efficiency_percent: actualWorkerHours > 0 ? (earnedStandardHours / actualWorkerHours) * 100 : 0,
    },
  };
};

const nullableNonNegative = value => value == null || String(value).trim() === '' || !Number.isFinite(Number(value)) || Number(value) < 0 ? null : Number(value);
const sumKnown = (a, b) => a === null || b === null ? null : a + b;

// Linked GC rows carry worker participation, not the event's physical output.
// Keep physical KPI separate from worker-earned credit and never invent missing data.
function calculateLinkedGcPerformance(report, rawLines, physicalEvents) {
  const lines = rawLines.map(calculateMachineLinePerformance);
  let hours = 0, ok = 0, ng = 0, maximum = 0;
  const seen = new Set();
  for (const line of lines) {
    const id = Number(line.machine_event_id);
    if (id > 0 && seen.has(id)) continue;
    if (id > 0) seen.add(id);
    const event = physicalEvents.get(id);
    const gross = nullableNonNegative(event?.machine_time_hours);
    const deduction = nullableNonNegative(event?.physical_deduction_hours);
    const net = gross === null || deduction === null || deduction > gross ? null : gross - deduction;
    const standard = nullableNonNegative(event?.standard_output);
    hours = sumKnown(hours, net);
    ok = sumKnown(ok, nullableNonNegative(event?.physical_ok_quantity));
    ng = sumKnown(ng, nullableNonNegative(event?.physical_ng_quantity));
    maximum = sumKnown(maximum, net === null || standard === null ? null : net * standard);
  }
  const output = sumKnown(ok, ng);
  const earned = lines.reduce((sum, line) => sum + line.earned_standard_hours, 0);
  const groupGross = nullableNonNegative(report.worker_group_total_hours);
  const groupDeduction = nullableNonNegative(report.worker_group_deduction_hours);
  const persisted = nullableNonNegative(report.actual_time);
  const workerHours = groupGross !== null && groupDeduction !== null && groupDeduction <= groupGross
    ? groupGross - groupDeduction : persisted > 0 ? persisted : null;
  return {
    performanceMode: "MACHINE",
    machine_lines: lines,
    machine_defects: aggregateMachineDefects(lines),
    manualPerformance: null,
    machinePerformance: {
      scope: 'PHYSICAL_EVENT', machine_count: seen.size, total_machine_hours: hours, total_ok: ok, total_ng: ng,
      physical_output: output, counted_output: output, maximum_output: maximum,
      efficiency_percent: maximum === null || output === null ? null : maximum > 0 ? output / maximum * 100 : 0,
      ok_rate_percent: output === null ? null : output > 0 ? ok / output * 100 : 0,
      ng_rate_percent: output === null ? null : output > 0 ? ng / output * 100 : 0,
    },
    workerPerformance: {
      actual_worker_hours: workerHours, earned_standard_hours: earned,
      efficiency_percent: workerHours === null ? null : workerHours > 0 ? earned / workerHours * 100 : 0,
    },
  };
}

const calculateReportPerformance = ({ report = {}, machineLines = [], physicalEvents } = {}) => {
  const rawLines = Array.isArray(machineLines) ? machineLines : [];
  const mode = String(report.operation_mode || "").trim().toUpperCase();
  const linkedGc = mode === "MACHINE" && (String(report.process_code || '').trim().toUpperCase() === 'GC' || Number(report.process_id) === 1) && rawLines.some(line => Number(line.machine_event_id) > 0);
  if (linkedGc && physicalEvents instanceof Map) return calculateLinkedGcPerformance(report, rawLines, physicalEvents);
  if (mode === "MANUAL" || rawLines.length === 0) return calculateManualPerformance(report);

  const lines = rawLines.map(calculateMachineLinePerformance);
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
    maximumOutput += line.maximum_output;
    earnedStandardHours += line.earned_standard_hours;
    totalMachineHours += Math.max(0, safeNumber(line.machine_time_hours));
  }
  // GC (Gia công) máy không còn thu thập actual_time cấp báo cáo (xem reportValidation.js:
  // isGiaCongMachineReport); report.actual_time khi đó hợp lệ bằng 0. Dùng tổng giờ máy làm
  // giờ công nhân trong trường hợp đó, cùng quy tắc với giaCongMachineAccounting.js và các
  // service Excel (commonProcessMonthlyExcelService.js/companyExcelExportService.js) đã dùng.
  // Các công đoạn máy khác (Mài, Đo, Ép, Cán) luôn có actual_time > 0 nên fallback này
  // không ảnh hưởng tới chúng.
  const reportedActualHours = Math.max(0, safeNumber(report.actual_time));
  const actualWorkerHours = reportedActualHours > 0 ? reportedActualHours : totalMachineHours;
  const machineDefects = aggregateMachineDefects(lines);

  return {
    performanceMode: "MACHINE",
    machine_lines: lines,
    machine_defects: machineDefects,
    manualPerformance: null,
    machinePerformance: {
      machine_count: machineCount,
      total_machine_hours: totalMachineHours,
      total_ok: totalOk,
      total_ng: totalNg,
      physical_output: physicalOutput,
      counted_output: countedOutput,
      maximum_output: maximumOutput,
      efficiency_percent: maximumOutput > 0 ? (countedOutput / maximumOutput) * 100 : 0,
      ok_rate_percent: physicalOutput > 0 ? (totalOk / physicalOutput) * 100 : 0,
      ng_rate_percent: physicalOutput > 0 ? (totalNg / physicalOutput) * 100 : 0,
    },
    workerPerformance: {
      actual_worker_hours: actualWorkerHours,
      earned_standard_hours: earnedStandardHours,
      efficiency_percent: actualWorkerHours > 0 ? (earnedStandardHours / actualWorkerHours) * 100 : 0,
    },
  };
};

module.exports = { parseDefects, calculateMachineLinePerformance, calculateManualPerformance, calculateReportPerformance };
