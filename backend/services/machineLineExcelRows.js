'use strict';

const { parseExcelDetailArray } = require('./excelDetailArray');

const { calculateMachineLinePerformance } = require('./machinePerformanceService');

const parseArray = parseExcelDetailArray;

const toNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const normalizeDeductions = (line) => parseArray(line.deductions ?? line.deductions_json)
  .map((item) => ({
    deduction_type_id: Number(item?.deduction_type_id ?? item?.id) || undefined,
    deduction_code: String(item?.deduction_code ?? item?.code ?? '').trim(),
    deduction_name: String(item?.deduction_name ?? item?.name ?? '').trim(),
    hours: Math.max(0, toNumber(item?.hours ?? item?.time))
  }))
  .filter((item) => item.hours > 0);

const lineOrder = (a, b) => toNumber(a.sort_order) - toNumber(b.sort_order)
  || toNumber(a.id) - toNumber(b.id);

function buildMachineExcelRows(reports) {
  return (Array.isArray(reports) ? reports : []).flatMap((report) => {
    const lines = (Array.isArray(report.machineLines) ? report.machineLines : [])
      .slice()
      .sort(lineOrder);
    if (!lines.length) return [report];

    return lines.map((line, lineIndex) => {
      const defects = parseArray(line.defects ?? line.defects_json);
      const deductions = normalizeDeductions(line);
      const detailHours = deductions.reduce((sum, item) => sum + item.hours, 0);
      const fallbackHours = Math.max(
        0,
        toNumber(line.deduction_time_hours),
        toNumber(line.adjustment_minutes) / 60
      );
      const deductionHours = deductions.length ? detailHours : fallbackHours;
      // For GC MACHINE, absent or invalid worker participation hours are
      // unknown. Physical event runtime must never manufacture worker hours.
      const isGcMachine = (String(report.process_code || '').trim().toUpperCase() === 'GC'
        || Number(report.process_id) === 1)
        && String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE';
      const isMaiMachine = (String(report.process_code || '').trim().toUpperCase() === 'MAI'
        || (!String(report.process_code || '').trim() && Number(report.process_id) === 2))
        && String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE';
      const rawHours = line.machine_time_hours;
      const machineHours = isGcMachine
        ? (rawHours == null || String(rawHours).trim() === '' || !Number.isFinite(Number(rawHours))
          || Number(rawHours) < 0 ? null : Number(rawHours))
        : Math.max(0, toNumber(rawHours));
      const savedRunHours = line.actual_time_hours == null || String(line.actual_time_hours).trim() === ''
        || !Number.isFinite(Number(line.actual_time_hours)) || Number(line.actual_time_hours) < 0
        ? null : Number(line.actual_time_hours);
      const workedHours = isMaiMachine ? savedRunHours
        : machineHours === null || (isGcMachine && deductionHours > machineHours)
          ? null : Math.max(0, machineHours - deductionHours);
      const rawStandard = line.standard_output;
      const standard = isGcMachine && (workedHours === null || rawStandard == null
        || String(rawStandard).trim() === '' || !Number.isFinite(Number(rawStandard))
        || Number(rawStandard) < 0)
        ? null : Math.max(0, toNumber(rawStandard));
      const performance = calculateMachineLinePerformance({ ...line, defects }, false, isMaiMachine);
      // GC worker quantities are saved line facts. Missing/invalid quantities
      // must not become zero simply because a generic performance helper coerces them.
      const workerQuantity = value => value == null || String(value).trim() === ''
        || !Number.isSafeInteger(Number(value)) || Number(value) < 0 ? null : Number(value);
      const workerOk = isGcMachine ? workerQuantity(line.ok_quantity) : performance.ok_quantity;
      const workerNg = isGcMachine ? workerQuantity(line.ng_quantity) : performance.ng_quantity;

      // A row is the worker's saved credit for one machine line. Never copy
      // report-level aggregate output/time/defects onto each machine row.
      return {
        ...report,
        machine_no: String(line.machine_code ?? report.machine_no ?? '').trim(),
        machine_code: String(line.machine_code ?? '').trim(),
        product_name: String(line.product_code ?? report.product_name ?? '').trim(),
        product_code: String(line.product_code ?? report.product_code ?? '').trim(),
        total_time: machineHours,
        actual_time: workedHours,
        deduction_time: deductionHours,
        standard_output: standard,
        ...(isMaiMachine ? {
          excelWorkerSnapshot: lineIndex === 0 ? {
            actual_time: report.actual_time,
            standard_output: report.standard_output,
            actual_output: report.actual_output,
            training_percent_snapshot: report.training_percent_snapshot
          } : null,
          actual_time_hours: savedRunHours,
          maximum_output: performance.maximum_output,
          runHoursStatus: performance.runHoursStatus
        } : {}),
        actual_output: isGcMachine ? (workerOk === null || workerNg === null ? null : workerOk + workerNg) : performance.counted_output,
        tt_ok: workerOk,
        tt_ng: workerNg,
        deductions,
        defects,
        // Prevent downstream aggregate KPI objects on the parent report from
        // being repeated on every line. KPI/approval data in storage is untouched.
        machinePerformance: null,
        machineAccounting: null,
        machineLines: [line],
        excelMachineLineId: line.id ?? null
      };
    });
  });
}

module.exports = { buildMachineExcelRows, parseArray };
