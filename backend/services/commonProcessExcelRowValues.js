'use strict';
const {savedMapping}=require('../../shared/xlbvSavedSummary.cjs');
const {project}=require('../../shared/xlbvMappingCandidate.cjs');
const { resolveReportExportTimes } = require('./commonProcessExportTimes');
const { detailValue } = require('./commonProcessExcelDetailValue');
const { dateKey } = require('./commonProcessExcelReportPreparation');
const { MAX_DEDUCTIONS, MAX_DEFECTS, LAST_COLUMN } = require('./commonProcessExcelColumns');
const { calculateMaiDoTarget, calculateGcMachineLineTarget, asNumber, strictProcessQuantity } = require('../../shared/productionMetricPrimitives.cjs');
const { mergeDefects } = require('../../shared/reportDetailNormalizer.cjs');
function num(value) { const n = Number(value ?? 0); return Number.isFinite(n) ? n : 0; }
function savedNumber(value) {
  if (value==null || !['number','string'].includes(typeof value) || String(value).trim()==='') return null;
  const n=Number(value);return Number.isFinite(n)&&n>=0?n:null;
}
function buildCommonProcessExcelRowValues(report, deductionTypes, defectTypes, index, calculationSettings = {}) {
  const processCode = [8,60002].includes(Number(report.process_id)) ? 'CAN' : [7,60003].includes(Number(report.process_id)) ? 'EP' : String(report.process_code || '').trim().toUpperCase();
  const sx3 = processCode === 'SX3' || Number(report.process_id) === 9;
  const gcMachine=(processCode==='GC'||Number(report.process_id)===1)
    && String(report.operation_mode||'').trim().toUpperCase()==='MACHINE';
  const gcUnallocatedOutput = gcMachine && report._gcUnallocatedPhysicalOutput === true;
  const gcMissingLines = gcMachine && (report._gcMachineLineMissing === true
    || (!Object.prototype.hasOwnProperty.call(report, '_gcMachineLineId')
      && (!Array.isArray(report.machineLines) || report.machineLines.length === 0)));
  // Process IDs are not stable across databases. A historical mapping on a
  // reassigned row is still XLBV-sensitive and must fail closed in the export.
  const { parseExtraData } = require('../../shared/productionMetricPrimitives.cjs');
  const unresolvedXlbv = processCode === 'XLBV'
    || Object.prototype.hasOwnProperty.call(parseExtraData(report.extra_data, true), 'xlbv_mapping_v1');
  const mapping=unresolvedXlbv?savedMapping(report):null;
  const projection=mapping?project(mapping,{maxReportHours:mapping.maxReportHours}):null;
  const workerPlan = ['CAN','EP'].includes(processCode);
  const approvedMaiDo = ['MAI','DO'].includes(processCode)
    && String(report.status || '').trim().toLowerCase() === 'approved';
  const approvedInspection = ['K1','K2'].includes(processCode)
    && String(report.status || '').trim().toLowerCase() === 'approved';
  const explicitK2 = (Number(report.process_id) === 5 || String(report.process_code || '').trim().toUpperCase() === 'K2') && require('../../shared/inspectionK2Workbook.cjs').shortageHours(report.extra_data).present;
  // Approved MAI/DO worker hours must use saved worker snapshots even if a
  // prepared parent row carries physical-machine Excel export times.
  const exportTimes = workerPlan || explicitK2 || sx3 || approvedMaiDo || approvedInspection
    ? resolveReportExportTimes({...report,process_code:processCode})
    : report.excelExportTimes || resolveReportExportTimes(report);
  const totalTime = gcMissingLines ? null : exportTimes.totalHours;
  const actualTime = gcMissingLines ? null : exportTimes.actualHours;
  const deductionTime = gcMissingLines ? null : exportTimes.deductionHours;

  // GC worker planned output applies the approved training snapshot once:
  // saved hourly standard × saved net worker hours × saved training factor.
  // Achievement divides credited output by that training-adjusted plan.
  // Non-GC process formulas retain their existing independent semantics.
  const standardRate = gcMissingLines ? null : unresolvedXlbv ? (mapping?.hourlyRate??null) : sx3 ? savedNumber(report.standard_output) : (workerPlan || approvedMaiDo || approvedInspection || processCode === 'GC') ? savedNumber(report.standard_output) : num(report.standard_output);
  // Zero is a legitimate approved snapshot. Do not replace it with OK + NG.
  const quantityCode = processCode === 'CAN' ? 'CAN' : 'EP';
  // Historical GC PRODUCT reports may have no actual_output snapshot while
  // retaining saved OK/NG or TT. Match the canonical GC Monthly fallback,
  // but never replace an explicit invalid value or MACHINE line unknowns.
  const gcSavedActual = savedNumber(report.actual_output);
  const gcActualMissing = report.actual_output == null || String(report.actual_output).trim() === '';
  const gcOk = savedNumber(report.tt_ok), gcNg = savedNumber(report.tt_ng);
  const gcProductActual = gcSavedActual !== null || !gcActualMissing ? gcSavedActual
    : gcOk !== null && gcNg !== null ? gcOk + gcNg : savedNumber(report.tt);
  const actual = gcMissingLines || gcUnallocatedOutput ? null : sx3 ? strictProcessQuantity(report.actual_output,'SX3') : unresolvedXlbv ? (mapping ? mapping.output : null) : workerPlan ? strictProcessQuantity(report.actual_output,quantityCode) : processCode === 'GC' ? (gcMachine ? gcSavedActual : gcProductActual) : (approvedMaiDo || approvedInspection) ? savedNumber(report.actual_output) : num(report.actual_output ?? (num(report.tt_ok) + num(report.tt_ng)));
  // Historical snapshot is authoritative; current worker training must not override it.
  const savedTraining = asNumber(report.training_percent_snapshot);
  const trainingPercent = workerPlan || approvedMaiDo || approvedInspection || sx3 || processCode === 'GC'
    ? (savedTraining !== null && savedTraining >= 0 && savedTraining <= 100 ? savedTraining : null)
    : Math.min(100, Math.max(0, num(report.training_percent_snapshot ?? report.training_percent ?? 100)));
  const trainingFactor = trainingPercent === null ? null : trainingPercent / 100;
  // GC PRODUCT and worker-machine Excel must use the approved training
  // snapshot in the denominator exactly once, regardless of UI settings.
  // This is the same saved worker plan as GC Monthly and Desktop.
  const useTrainingPlan = explicitK2 || approvedInspection || ['MAI','DO','GC'].includes(processCode);
  const target = workerPlan
    ? calculateMaiDoTarget({hours:asNumber(report.actual_time),hourlyStandard:asNumber(report.standard_output),factor:1,output:actual})
    : useTrainingPlan ? calculateMaiDoTarget({hours:actualTime,hourlyStandard:standardRate,factor:trainingFactor,output:actual}) : null;
  // GC MACHINE rounds each worker-machine target before aggregation. Match
  // GC Monthly and the shared Desktop/Backend engine, not generic MAI/DO math.
  const gcLinePlan = gcMachine && !gcMissingLines && !gcUnallocatedOutput
    && standardRate !== null && actualTime !== null && actualTime >= 0
    && trainingFactor !== null
    ? calculateGcMachineLineTarget(standardRate, actualTime, trainingFactor)
    : null;
  const gcUnknownTime = gcMachine && actualTime == null;
  const standard = gcMissingLines || gcUnallocatedOutput ? null : sx3 ? (standardRate===null||savedNumber(report.actual_time)===null||savedTraining===null||savedTraining>100?null:standardRate*savedNumber(report.actual_time)*savedTraining/100) : gcUnknownTime ? null : unresolvedXlbv ? (projection?.plannedOutput??null) : gcMachine ? gcLinePlan : workerPlan || useTrainingPlan ? target.plannedOutput : standardRate * actualTime;
  const achievement = gcMissingLines ? null : sx3 ? (standard===null||actual===null||standard<=0?null:actual/standard) : gcUnknownTime ? null : unresolvedXlbv ? (projection?.achievement??null) : gcMachine ? (standard > 0 && actual !== null ? actual / standard : null) : workerPlan || useTrainingPlan ? target.achievement : (processCode === 'GC' && (standard === null || actual === null || trainingFactor === null || standard <= 0) ? null : standard > 0 ? (actual / standard) * trainingFactor : 0);
  // Missing/invalid GC worker OK/NG are unknown, not zero. This also keeps
  // the Excel NG ratio from implying a complete worker quantity snapshot.
  const ok = gcMissingLines || gcUnallocatedOutput ? null : sx3 ? strictProcessQuantity(report.tt_ok,'SX3') : unresolvedXlbv ? (mapping ? mapping.ok : null) : workerPlan ? strictProcessQuantity(report.tt_ok,quantityCode) : processCode === 'GC' ? savedNumber(report.tt_ok) : num(report.tt_ok);
  const ng = gcMissingLines || gcUnallocatedOutput ? null : sx3 ? strictProcessQuantity(report.tt_ng,'SX3') : unresolvedXlbv ? (mapping ? mapping.ng : null) : workerPlan ? strictProcessQuantity(report.tt_ng,quantityCode) : processCode === 'GC' ? savedNumber(report.tt_ng) : num(report.tt_ng);
  const ngRate = gcMissingLines ? null : actual > 0 && ng !== null ? ng / actual : workerPlan || unresolvedXlbv || sx3 || processCode === 'GC' ? null : 0;
  const deductions = Array.isArray(exportTimes.deductions) ? exportTimes.deductions : [];
  const defects = processCode === 'CAN' ? mergeDefects(report,report.defects,report.machineLines || report.machine_lines) : Array.isArray(report.defects) ? report.defects : [];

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
    unresolvedXlbv ? (mapping?.trainingFactor??null) : trainingFactor, totalTime, actualTime,
    detailValue(deductions, null, 'Chuyển mã', 'hours'), deductionTime, (workerPlan || unresolvedXlbv || sx3 || processCode === 'GC') && (standard === null || actual === null) ? null : Math.max(0, standard - actual),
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
