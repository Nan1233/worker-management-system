'use strict';
const { resolveReportExportTimes } = require('./commonProcessExportTimes');
const { detailValue } = require('./commonProcessExcelDetailValue');
const { dateKey } = require('./commonProcessExcelReportPreparation');
const { MAX_DEDUCTIONS, MAX_DEFECTS, LAST_COLUMN } = require('./commonProcessExcelColumns');
function num(value) { const n = Number(value ?? 0); return Number.isFinite(n) ? n : 0; }
function savedNumber(value) {
  if (value==null || !['number','string'].includes(typeof value) || String(value).trim()==='') return null;
  const n=Number(value);return Number.isFinite(n)&&n>=0?n:null;
}
function savedQuantity(value) {
  const n=savedNumber(value);return Number.isSafeInteger(n)?n:null;
}
function buildCommonProcessExcelRowValues(report, deductionTypes, defectTypes, index) {
  const gcUnknownTime = (String(report.process_code || '').trim().toUpperCase() === 'GC' || Number(report.process_id) === 1) && (report.excelExportTimes || resolveReportExportTimes(report)).actualHours == null;
  const sx3=String(report.process_code||'').trim().toUpperCase()==='SX3'||Number(report.process_id)===9;
  const exportTimes = report.excelExportTimes || resolveReportExportTimes(report);
  const totalTime = exportTimes.totalHours;
  const actualTime = exportTimes.actualHours;
  const deductionTime = exportTimes.deductionHours;

  // Business rule for Excel:
  //   Định mức = Định mức SP/h × số giờ thực tế
  //   % định mức = TT / Định mức × % học việc
  // The training percentage is the immutable snapshot captured at report time.
  const standardRate = sx3?savedNumber(report.standard_output):num(report.standard_output);
  // Zero is a legitimate approved snapshot. Do not replace it with OK + NG.
  const actual = sx3?savedQuantity(report.actual_output):num(report.actual_output ?? (num(report.tt_ok) + num(report.tt_ng)));
  // Historical snapshot is authoritative; current worker training must not override it.
  const trainingPercent = Math.min(100, Math.max(0, num(report.training_percent_snapshot ?? report.training_percent ?? 100)));
  const trainingFactor = trainingPercent / 100;
  const savedTraining=savedNumber(report.training_percent_snapshot);
  const standard = gcUnknownTime ? null : sx3 ? (standardRate===null||savedNumber(report.actual_time)===null||savedTraining===null||savedTraining>100?null:standardRate*savedNumber(report.actual_time)*savedTraining/100) : standardRate * actualTime;
  const achievement = gcUnknownTime ? null : sx3&&(standard===null||actual===null||standard<=0)?null:standard > 0 ? (actual / standard) * (sx3?1:trainingFactor) : 0;
  const ok = sx3?savedQuantity(report.tt_ok):num(report.tt_ok);
  const ng = sx3?savedQuantity(report.tt_ng):num(report.tt_ng);
  const ngRate = actual > 0 && ng!==null ? ng / actual : sx3?null:0;
  const deductions = Array.isArray(exportTimes.deductions) ? exportTimes.deductions : [];
  const defects = Array.isArray(report.defects) ? report.defects : [];

  const deductionValues = deductionTypes.slice(0, MAX_DEDUCTIONS).map((t) => detailValue(deductions, t.id, t.name, 'hours'));
  const defectValues = defectTypes.slice(0, MAX_DEFECTS).map((t) => detailValue(defects, t.id, t.name, 'quantity'));
  // All common-process worksheets use the same fixed 53-column template.
  // Padding both detail blocks prevents production totals and dates shifting
  // into the wrong columns when a process has fewer active deduction/NG types.
  while (deductionValues.length < MAX_DEDUCTIONS) deductionValues.push(null);
  while (defectValues.length < MAX_DEFECTS) defectValues.push(null);
  const workDate = dateKey(report.work_date);
  const values = [
    index + 1, report.worker_code ?? '', report.full_name ?? report.worker_name ?? '', report.machine_no ?? '', report.shift ?? '',
    trainingFactor, totalTime, actualTime,
    detailValue(deductions, null, 'Chuyển mã', 'hours'), deductionTime, (gcUnknownTime || sx3&&(standard===null||actual===null))?null:Math.max(0, standard - actual),
    ...deductionValues,
    report.product_name ?? '', standard, actual, achievement,
    workDate ? new Date(`${workDate}T00:00:00`) : null,
    standardRate, ok, ng, ngRate,
    ...defectValues, ok, ng
  ];

  if (values.length !== LAST_COLUMN) {
    throw new Error(`Invalid common-process Excel row width: expected ${LAST_COLUMN}, received ${values.length}`);
  }
  return values;
}
module.exports = { buildCommonProcessExcelRowValues };
