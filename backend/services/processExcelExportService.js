const path = require('node:path');
const fs = require('node:fs/promises');
const db = require('../config/db');
const { getActorProcessScope, assertProcessScope, scopeSql } = require('./processAuthorizationService');
const { assertReportVolume, chunkArray } = require('./excelExportGuards');
const { hasColumn } = require('./schemaCompatibilityService');
const { calculateReportPerformance, calculateGcPhysicalEventOutput } = require('./machinePerformanceService');
const { assertTrainingSnapshotAvailable } = require('./trainingSnapshotService');
const { buildTemplateDrivenProcessWorkbook } = require('./templateDrivenProcessExcelExportService');

const query = (sql, params = []) => new Promise((resolve, reject) => {
  db.query(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
});

const normalizeYearMonth = (value) => {
  const yearMonth = String(value || '').slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) {
    throw new Error('Tháng xuất Excel không hợp lệ');
  }
  return yearMonth;
};

const monthRange = (yearMonth) => {
  const [year, month] = yearMonth.split('-').map(Number);
  const start = `${yearMonth}-01`;
  const nextDate = new Date(year, month, 1);
  const next = `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}-01`;
  return { start, next };
};

const safeName = (value, fallback = 'Cong doan') => String(value || fallback)
  .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
  .replace(/\s+/g, ' ')
  .trim() || fallback;

const slugName = (value) => safeName(value)
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd')
  .replace(/Đ/g, 'D')
  .replace(/[^a-zA-Z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '') || 'cong-doan';


const { buildGiaCongMachineAccounting } = require('./giaCongMachineAccounting');

function appendDetails(result, rows, mapper) {
  for (const row of rows) {
    const id = Number(row.report_id);
    if (!result.has(id)) result.set(id, []);
    result.get(id).push(mapper(row));
  }
}

async function listProcessesForMonth(value, options = {}) {
  const yearMonth = normalizeYearMonth(value);
  const { start, next } = monthRange(yearMonth);
  const scope = options.actor ? await getActorProcessScope(options.actor) : { type:'ALL', processIds:null };
  const scoped = scopeSql(scope, 'p.id', [start, next]);
  const rows = await query(
    `SELECT p.id, p.process_code, p.process_name, COUNT(pr.id) AS report_count
       FROM processes p
       LEFT JOIN production_reports pr
         ON pr.process_id = p.id
        AND LOWER(TRIM(COALESCE(pr.status, ''))) = 'approved'
        AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(pr.id AS CHAR))
        AND pr.work_date >= ?
        AND pr.work_date < ?
      WHERE LOWER(COALESCE(p.status, 'active')) IN ('active', 'enabled', '1') ${scoped.clause}
      GROUP BY p.id, p.process_code, p.process_name
      ORDER BY CASE WHEN UPPER(p.process_code) = 'GC' THEN 0 ELSE 1 END, p.id`,
    scoped.params
  );

  return rows.map((row) => ({
    ...row,
    id: Number(row.id),
    report_count: Number(row.report_count || 0)
  }));
}

async function loadProcessMonthReports(value, processId, options = {}) {
  if (options.actor) await assertProcessScope(options.actor, processId, { action:'PROCESS_EXPORT' });
  const yearMonth = normalizeYearMonth(value);
  const { start, next } = monthRange(yearMonth);
  const [supportsEntryDate, supportsExtraData] = await Promise.all([
    hasColumn('production_reports', 'entry_date'),
    hasColumn('production_reports', 'extra_data')
  ]);
  const entryDateSelect = supportsEntryDate
    ? 'COALESCE(pr.entry_date, DATE(pr.created_at), pr.work_date) AS entry_date'
    : 'COALESCE(DATE(pr.created_at), pr.work_date) AS entry_date';
  const extraDataSelect = supportsExtraData
    ? 'pr.extra_data AS extra_data'
    : 'NULL AS extra_data';

  const reports = await query(
    `SELECT
        pr.id, pr.source_temp_id, pr.worker_id, pr.process_id,
        wg.worker_total_hours AS worker_group_total_hours, wg.worker_deduction_hours AS worker_group_deduction_hours,
        pr.work_date, ${entryDateSelect}, pr.shift, pr.operation_type,
        pr.operation_mode, pr.machine_no, pr.product_name,
        pr.total_time, pr.actual_time, pr.deduction_time,
        pr.standard_output, pr.actual_output, pr.tt_ok, pr.tt_ng,
        pr.note, ${extraDataSelect}, pr.status, pr.review_note,
        pr.reviewed_by, pr.approved_at, pr.created_at, pr.updated_at,
        w.worker_code, w.training_percent AS worker_training_percent,
        pr.training_percent_snapshot,
        COALESCE(pr.training_percent_snapshot, w.training_percent, 100) AS training_percent,
        w.position, w.department,
        u.full_name, p.process_name, p.process_code
       FROM production_reports AS pr
       INNER JOIN workers AS w ON w.id = pr.worker_id
       INNER JOIN users AS u ON u.id = w.user_id
       INNER JOIN processes AS p ON p.id = pr.process_id
       LEFT JOIN gc_worker_report_groups wg ON UPPER(p.process_code)='GC' AND UPPER(COALESCE(pr.operation_mode,''))='MACHINE' AND wg.worker_id=pr.worker_id AND wg.process_id=pr.process_id AND wg.work_date=pr.work_date AND wg.shift=pr.shift AND wg.gc_group_request_id=BINARY JSON_UNQUOTE(JSON_EXTRACT(pr.extra_data,'$.gc_group_request_id'))
      WHERE LOWER(TRIM(COALESCE(pr.status, ''))) = 'approved'
        AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(pr.id AS CHAR))
        AND pr.work_date >= ?
        AND pr.work_date < ?
        AND pr.process_id = ?
      ORDER BY pr.work_date, w.worker_code, pr.machine_no, pr.created_at, pr.id`,
    [start, next, Number(processId)]
  );

  reports.physicalMachineEvents = await query(
    `SELECT e.id,e.process_id,e.machine_id,e.machine_code,e.product_code,e.work_date,e.shift,
            e.physical_ok_quantity,e.physical_ng_quantity,e.physical_counted_output,e.physical_total_output,
            e.machine_time_hours,e.physical_deduction_hours,e.maximum_output,e.standard_output,e.standard_version_id,e.machine_standard_id,
            e.status
       FROM machine_production_events e
      WHERE e.status='approved' AND e.process_id=? AND e.work_date>=? AND e.work_date<?
      ORDER BY e.work_date,e.shift,e.machine_code,e.id`,
    [Number(processId), start, next]
  );

  for (const report of reports) {
    const hasTrainingSnapshot = report.training_percent_snapshot !== null
      && report.training_percent_snapshot !== undefined
      && String(report.training_percent_snapshot).trim() !== '';
    if (!hasTrainingSnapshot) {
      // Legacy approved reports did not persist the immutable snapshot. Keep
      // them exportable, but prefer the worker master % currently shown in the
      // worker list instead of silently replacing it with 100%.
      report.training_percent = Number.isFinite(Number(report.worker_training_percent))
        ? Number(report.worker_training_percent)
        : 100;
      report.trainingSnapshotSource = report.worker_training_percent !== null
        && report.worker_training_percent !== undefined
        ? 'LEGACY_WORKER_MASTER'
        : 'LEGACY_DEFAULT_100';
      delete report.training_percent_snapshot;
    } else {
      assertTrainingSnapshotAvailable(report);
      report.trainingSnapshotSource = 'IMMUTABLE_SNAPSHOT';
    }

  }

  const reportIds = reports.map((report) => Number(report.id));
  const [deductionTypes, defectTypes] = await Promise.all([
    query(`SELECT id, process_id, deduction_code AS code, deduction_name AS name, deduction_code, deduction_name, sort_order FROM deduction_types WHERE process_id=? AND status='active' ORDER BY sort_order,id`, [Number(processId)]),
    query(`SELECT id, process_id, defect_code AS code, defect_name AS name, defect_code, defect_name, sort_order FROM defect_types WHERE process_id=? AND status='active' ORDER BY sort_order,id`, [Number(processId)]),
  ]);

  reports.deductionTypes = deductionTypes;
  reports.defectTypes = defectTypes;
  if (!reportIds.length) return reports;

  const deductions = new Map();
  const defects = new Map();
  const machineLines = new Map();
  for (const ids of chunkArray(reportIds, Number(process.env.EXCEL_DETAIL_BATCH_SIZE || 400))) {
    const placeholders = ids.map(() => '?').join(',');
    const [deductionsBatch, defectsBatch, machineBatch] = await Promise.all([
      query(`SELECT prd.report_id, prd.deduction_type_id, dt.deduction_code, dt.deduction_name, prd.hours FROM production_report_deductions prd LEFT JOIN deduction_types dt ON dt.id=prd.deduction_type_id WHERE prd.report_id IN (${placeholders}) ORDER BY prd.report_id,COALESCE(dt.sort_order,999999),prd.deduction_type_id`, ids),
      query(`SELECT prd.report_id, prd.defect_type_id, dt.defect_code, dt.defect_name, prd.quantity FROM production_report_defects prd LEFT JOIN defect_types dt ON dt.id=prd.defect_type_id WHERE prd.report_id IN (${placeholders}) ORDER BY prd.report_id,COALESCE(dt.sort_order,999999),prd.defect_type_id`, ids),
      query(`SELECT * FROM production_report_machine_lines WHERE report_id IN (${placeholders}) ORDER BY report_id,sort_order,id`, ids)
    ]);
    appendDetails(deductions, deductionsBatch, (row) => ({
      id: Number(row.id ?? row.deduction_type_id),
      deduction_type_id: Number(row.deduction_type_id),
      code: row.code || row.deduction_code || '',
      name: row.name || row.deduction_name || '',
      deduction_code: row.code || row.deduction_code || '',
      deduction_name: row.name || row.deduction_name || '',
      hours: Number(row.hours) || 0
    }));
    appendDetails(defects, defectsBatch, (row) => ({
      defect_type_id: Number(row.defect_type_id),
      defect_code: row.defect_code || '',
      defect_name: row.defect_name || '',
      quantity: Number(row.quantity) || 0
    }));
    appendDetails(machineLines, machineBatch, (row) => row);
  }
  const physicalEventsById = new Map((reports.physicalMachineEvents || []).map((event) => [Number(event.id), event]));
  const machineAccountingContext = { seenEvents: new Set(), seenDeductionKeys: new Set() };
  const physicalOutputContext = { seenEvents: new Set() };
  reports.forEach((report) => {
    const id = Number(report.id);
    report.deductions = deductions.get(id) || [];
    report.defects = defects.get(id) || [];
    report.machineLines = (machineLines.get(id) || []).map((line) => {
      const event = physicalEventsById.get(Number(line.machine_event_id));
      return {
        ...line,
        // Export uses physical machine time when a machine event exists.
        // Keep machine_time_hours intact because it remains worker participation time.
        excel_machine_time_hours: Number(line.machine_event_id)
          ? (event?.machine_time_hours == null || String(event.machine_time_hours).trim()==='' || !Number.isFinite(Number(event.machine_time_hours)) || Number(event.machine_time_hours)<0 ? null : Number(event.machine_time_hours))
          : (line.machine_time_hours == null || String(line.machine_time_hours).trim() === ''
            || !Number.isFinite(Number(line.machine_time_hours)) || Number(line.machine_time_hours) < 0
              ? null : Number(line.machine_time_hours))
      };
    });
    Object.assign(report, calculateReportPerformance({
      report,
      machineLines: report.machineLines, physicalEvents: physicalEventsById
    }));
    if (String(report.process_code || '').trim().toUpperCase() === 'GC' && String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE') {
      report.machineAccounting = buildGiaCongMachineAccounting(report, physicalEventsById, machineAccountingContext);
      // Separate event-unique physical output from per-worker participation metrics.
      report.gcPhysicalEventOutput = calculateGcPhysicalEventOutput(report.machineLines, physicalEventsById, physicalOutputContext);
      report.machinePerformance = report.machinePerformance || null;
      report.machineDeductions = report.machineAccounting.deductions;
    }
    report.dataSource = 'production_reports';
    report.isApprovedDatabaseRecord = true;
  });
  reports.deductionTypes = deductionTypes;
  reports.defectTypes = defectTypes;
  return reports;
}

async function buildProcessWorkbook(value, processId, options = {}) {
  const yearMonth = normalizeYearMonth(value);
  const processRows = await query(
    'SELECT id, process_code, process_name FROM processes WHERE id = ? LIMIT 1',
    [Number(processId)]
  );
  const selectedProcess = processRows[0];
  if (!selectedProcess) {
    const error = new Error('Không tìm thấy công đoạn cần xuất Excel');
    error.statusCode = 404;
    throw error;
  }

  await assertReportVolume({ yearMonth, processIds: [Number(processId)] });
  const useV6 = process.env.KTC_WEB_V6_EXCEL_ENABLED === 'true';
  const reports = useV6 ? [] : await loadProcessMonthReports(yearMonth, processId);
  const processName = reports[0]?.process_name || selectedProcess.process_name || `Cong doan ${processId}`;
  const tempRoot = process.env.EXCEL_PROCESS_TEMP_ROOT || path.join(process.cwd(), 'exports-process');
  const [year, month] = yearMonth.split('-');
  const processFolder = safeName(processName);
  const folder = path.join(tempRoot, year, processFolder, month);
  await fs.mkdir(folder, { recursive: true });

  const result = await buildTemplateDrivenProcessWorkbook(reports, yearMonth, {
    actor: options.actor,
    processId: Number(processId),
    processCode: selectedProcess.process_code,
    processName: processFolder,
    exportRoot: tempRoot,
    fileName: `Bao-cao-${slugName(processName)}-${month}-${year}.xlsx`
  });
  return {
    path: result.archivePath,
    ...(useV6 ? { archiveDirectory: result.archiveDirectory } : {}),
    fileName: result.fileName,
    processId: Number(processId),
    processName,
    processCode: result.processCode,
    templateFile: result.templateFile,
    templateSheet: result.templateSheet,
    templateHeaderRow: result.templateHeaderRow,
    dataStartRow: result.dataStartRow,
    removedBrokenFormulas: result.removedBrokenFormulas,
    reportCount: useV6 ? result.reportCount : reports.length,
    yearMonth
  };
}

module.exports = {
  listProcessesForMonth,
  loadProcessMonthReports,
  buildProcessWorkbook,
  normalizeYearMonth,
  buildGiaCongMachineAccounting
};