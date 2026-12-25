const db = require('../config/db');
const { getActorProcessScope } = require('./processAuthorizationService');
const { assertReportVolume, chunkArray } = require('./excelExportGuards');
const { hasColumn } = require('./schemaCompatibilityService');
const { assertTrainingSnapshotAvailable } = require('./trainingSnapshotService');
const { buildGiaCongMachineAccounting } = require('./giaCongMachineAccounting');
const { calculateGcPhysicalEventOutput } = require('./machinePerformanceService');
const { resolveReportDefects } = require('../domain/gcWorkerDefectResolver.cjs');

const PROCESS_CODES = ['CAN','EP','XLBV','GC','MAI','DO','K1','K2','SX3','CVK'];
const defaultQuery = (sql, params = []) => db.promise().query(sql, params).then(([rows]) => rows);

function monthRange(yearMonth) {
  const [year, month] = String(yearMonth).split('-').map(Number);
  const start = `${yearMonth}-01`;
  const nextDate = new Date(year, month, 1);
  const next = `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}-01`;
  return { start, next };
}

function mapDetails(rows, reportIds, mapper) {
  const result = new Map(reportIds.map((id) => [Number(id), []]));
  for (const row of rows) {
    const id = Number(row.report_id);
    if (!result.has(id)) result.set(id, []);
    result.get(id).push(mapper(row));
  }
  return result;
}

function sumPositive(rows, field) {
  return (Array.isArray(rows) ? rows : []).reduce((sum, row) => {
    const value = Number(row?.[field]);
    return sum + (Number.isFinite(value) && value > 0 ? value : 0);
  }, 0);
}

function sameNumber(a, b, tolerance = 0.01) {
  return Math.abs(Number(a || 0) - Number(b || 0)) <= tolerance;
}

function groupMachineDefects(rows, keyField) {
  const result = new Map();
  const seenPhysicalDefects = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = Number(row?.[keyField]);
    if (!Number.isInteger(key) || key <= 0) continue;
    // The event-defect SQL joins the worker lines. Two participants can
    // therefore return the same physical defect ID twice; it is not two NG.
    if (keyField === 'machine_event_id' && Number(row?.id) > 0) {
      const identity = key + ':' + Number(row.id);
      if (seenPhysicalDefects.has(identity)) continue;
      seenPhysicalDefects.add(identity);
    }
    if (!result.has(key)) result.set(key, []);
    result.get(key).push({
      id: Number(row.id) || undefined,
      defect_type_id: Number(row.defect_type_id) || undefined,
      defect_code: row.defect_code || '',
      defect_name: row.defect_name || '',
      quantity: Number(row.quantity) || 0,
      responsible_worker_id: Number(row.responsible_worker_id) || null
    });
  }
  return result;
}

function hydrateMachineLineDefects(machineLines, machineDefectsByLine, eventDefectsByEvent, workerId = null) {
  return (Array.isArray(machineLines) ? machineLines : []).map((line) => {
    const persisted = machineDefectsByLine.get(Number(line.id)) || [];
    if (persisted.length) return { ...line, defects: persisted, defects_json: JSON.stringify(persisted) };
    if (line?.defects_json) return line;
    // Event NG is physical truth, not a credit assigned to every worker.
    // Only use this fallback for the explicitly responsible participant.
    const eventDetails = (eventDefectsByEvent.get(Number(line.machine_event_id)) || [])
      .filter(item => Number(item.responsible_worker_id) > 0
        && Number(item.responsible_worker_id) === Number(workerId));
    if (eventDetails.length) return { ...line, defects: eventDetails, defects_json: JSON.stringify(eventDetails) };
    return { ...line, defects: [] };
  });
}

async function loadBulkCompanyReports(yearMonth, actor, selectedCodes = PROCESS_CODES, options = {}) {
  // Internal only: callers must supply a snapshot-bound query before enabling pages.
  const page = options.page;
  if (page && (selectedCodes.length !== 1 || typeof options.query !== 'function' || !Number.isSafeInteger(page.afterId) || page.afterId < 0 || !Number.isInteger(page.limit) || page.limit < 1 || page.limit > 500)) throw Object.assign(new Error('Invalid Excel page options'), {status:400});
  const query = options.query || defaultQuery;
  const codes = [...new Set(selectedCodes)];
  if (!codes.length || codes.some(code => !PROCESS_CODES.includes(code))) throw Object.assign(new Error('Công đoạn xuất Excel không hợp lệ'), { status: 400 });
  const { start, next } = monthRange(yearMonth);
  const placeholders = codes.map(() => '?').join(',');
  const allProcesses = await query(
    `SELECT id, process_code, process_name
       FROM processes
      WHERE UPPER(TRIM(process_code)) IN (${placeholders})
      ORDER BY id`,
    codes
  );

  const scope = actor ? await getActorProcessScope(actor) : { type: 'ALL', processIds: null };
  const processes = scope.type === 'ALL'
    ? allProcesses
    : allProcesses.filter((row) => scope.processIds.has(Number(row.id)));
  const processIds = processes.map((row) => Number(row.id));

  if (processIds.length && !page) await assertReportVolume({ yearMonth, processIds, perProcess: true });

  const processData = Object.fromEntries(codes.map((code) => [code, {
    processId: null,
    processCode: code,
    processName: code,
    reports: [],
    physicalMachineEvents: [],
    deductionTypes: [],
    defectTypes: [],
    formulaSettingsByDate: {}
  }]));
  if (!processIds.length) return { processData, processIds, scope };

  const processPlaceholders = processIds.map(() => '?').join(',');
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
        CONCAT(wg.worker_id, ':', HEX(wg.gc_group_request_id)) AS worker_group_id, wg.worker_total_hours AS worker_group_total_hours, wg.worker_deduction_hours AS worker_group_deduction_hours,
        pr.work_date, ${entryDateSelect},
        temp.created_at AS submitted_at,
        pr.shift, pr.operation_type,
        pr.operation_mode, pr.machine_no, pr.product_name,
        pr.total_time, pr.actual_time, pr.deduction_time,
        pr.standard_output, pr.actual_output, pr.tt_ok, pr.tt_ng,
        pr.kqd_dap_lai, pr.kqd_tuot, pr.vo_do_long, pr.xuoc_do_long,
        pr.cong_gay, pr.xoay, pr.khong_dut, pr.bavia_hut, pr.ppcm,
        pr.loi_cao_su, pr.ng_kich_thuoc, pr.cat_lem,
        pr.note, ${extraDataSelect}, pr.status, pr.review_note,
        pr.reviewed_by, pr.approved_at, pr.created_at, pr.updated_at,
        w.worker_code, w.training_percent AS worker_training_percent,
        pr.training_percent_snapshot,
        COALESCE(pr.training_percent_snapshot, w.training_percent, 100) AS training_percent,
        w.position, w.department,
        u.full_name, p.process_name, p.process_code
       FROM production_reports pr
       LEFT JOIN workers w ON w.id = pr.worker_id
       LEFT JOIN users u ON u.id = w.user_id
       LEFT JOIN processes p ON p.id = pr.process_id
       LEFT JOIN production_reports_temp temp ON temp.id = pr.source_temp_id
       LEFT JOIN gc_worker_report_groups wg ON p.process_code='GC' AND UPPER(COALESCE(pr.operation_mode,''))='MACHINE' AND wg.worker_id=pr.worker_id AND wg.process_id=pr.process_id AND wg.work_date=pr.work_date AND wg.shift=pr.shift AND wg.gc_group_request_id=BINARY JSON_UNQUOTE(JSON_EXTRACT(pr.extra_data,'$.gc_group_request_id'))
      WHERE LOWER(TRIM(COALESCE(pr.status, ''))) = 'approved'
        AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(pr.id AS CHAR))
        AND pr.work_date >= ? AND pr.work_date < ?
        AND pr.process_id IN (${processPlaceholders})
      ${page ? 'AND pr.id > ? ORDER BY pr.id LIMIT ?' : 'ORDER BY pr.work_date, w.worker_code, pr.machine_no, pr.created_at, pr.id'}`,
    [start, next, ...processIds, ...(page ? [page.afterId, page.limit] : [])]
  );

  for (const report of reports) {
    const hasTrainingSnapshot = report.training_percent_snapshot !== null
      && report.training_percent_snapshot !== undefined
      && String(report.training_percent_snapshot).trim() !== '';
    if (!hasTrainingSnapshot) {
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
  const [physicalMachineEvents, deductionTypes, defectTypes] = await Promise.all([
    page ? Promise.resolve([]) : query(
      `SELECT e.id,e.process_id,e.machine_id,e.machine_code,e.product_code,e.work_date,e.shift,
              e.physical_ok_quantity,e.physical_ng_quantity,e.physical_counted_output,e.physical_total_output,
              e.machine_time_hours,e.physical_deduction_hours,e.maximum_output,e.standard_output,e.standard_version_id,e.machine_standard_id ,e.status
         FROM machine_production_events e
        WHERE e.status='approved' AND e.process_id IN (${processPlaceholders})
          AND e.work_date>=? AND e.work_date<?
        ORDER BY e.work_date,e.shift,e.machine_code,e.id`,
      [...processIds, start, next]
    ),
    query(`SELECT id, process_id, deduction_code AS code, deduction_name AS name, deduction_code, deduction_name, sort_order FROM deduction_types WHERE process_id IN (${processPlaceholders}) AND status='active' ORDER BY process_id,sort_order,id`, processIds),
    query(`SELECT id, process_id, defect_code AS code, defect_name AS name, defect_code, defect_name, sort_order FROM defect_types WHERE process_id IN (${processPlaceholders}) AND status='active' ORDER BY process_id,sort_order,id`, processIds)
  ]);

  let deductionRows = [];
  let defectRows = [];
  let machineLineRows = [];
  let machineDefectRows = [];
  let eventDefectRows = [];
  for (const ids of chunkArray(reportIds, Number(process.env.EXCEL_DETAIL_BATCH_SIZE || 1000))) {
    const p = ids.map(() => '?').join(',');
    const [d, f, m, md, ed] = await Promise.all([
      query(`SELECT prd.report_id, prd.deduction_type_id, dt.deduction_code, dt.deduction_name, prd.hours FROM production_report_deductions prd LEFT JOIN deduction_types dt ON dt.id=prd.deduction_type_id WHERE prd.report_id IN (${p}) ORDER BY prd.report_id,COALESCE(dt.sort_order,999999),prd.deduction_type_id`, ids),
      query(`SELECT prd.report_id, prd.defect_type_id, dt.defect_code, dt.defect_name, prd.quantity FROM production_report_defects prd LEFT JOIN defect_types dt ON dt.id=prd.defect_type_id WHERE prd.report_id IN (${p}) ORDER BY prd.report_id,COALESCE(dt.sort_order,999999),prd.defect_type_id`, ids),
      query(`SELECT * FROM production_report_machine_lines WHERE report_id IN (${p}) ORDER BY report_id,sort_order,id`, ids),
      query(`SELECT ml.report_id, md.id, md.machine_line_id, md.defect_type_id, md.defect_code, md.defect_name, md.quantity
               FROM production_report_machine_defects md
               INNER JOIN production_report_machine_lines ml ON ml.id=md.machine_line_id
              WHERE ml.report_id IN (${p}) AND md.quantity > 0
              ORDER BY ml.report_id,md.machine_line_id,md.id`, ids),
      query(`SELECT ml.report_id, ed.id, ed.machine_event_id, ed.defect_type_id, ed.defect_code, ed.defect_name, ed.quantity, ed.responsible_worker_id
               FROM machine_production_event_defects ed
               INNER JOIN production_report_machine_lines ml ON ml.machine_event_id=ed.machine_event_id
              WHERE ml.report_id IN (${p}) AND ed.quantity > 0
              ORDER BY ml.report_id,ed.machine_event_id,ed.id`, ids)
    ]);
    deductionRows.push(...d); defectRows.push(...f); machineLineRows.push(...m); machineDefectRows.push(...md); eventDefectRows.push(...ed);
  }

  let tempDeductionRows = [];
  let tempDefectRows = [];
  const sourceTempIds = [...new Set(
    reports.map((report) => Number(report.source_temp_id)).filter((id) => Number.isInteger(id) && id > 0)
  )];
  for (const ids of chunkArray(sourceTempIds, Number(process.env.EXCEL_DETAIL_BATCH_SIZE || 1000))) {
    const p = ids.map(() => '?').join(',');
    const [deductions, defects] = await Promise.all([
      query(
        `SELECT ptd.temp_report_id, ptd.deduction_type_id, dt.deduction_code, dt.deduction_name, ptd.hours
           FROM production_temp_deductions ptd
           LEFT JOIN deduction_types dt ON dt.id=ptd.deduction_type_id
          WHERE ptd.temp_report_id IN (${p})
          ORDER BY ptd.temp_report_id,COALESCE(dt.sort_order,999999),ptd.deduction_type_id`,
        ids
      ),
      query(
        `SELECT ptd.temp_report_id, ptd.defect_type_id, dt.defect_code, dt.defect_name, ptd.quantity
           FROM production_temp_defects ptd
           LEFT JOIN defect_types dt ON dt.id=ptd.defect_type_id
          WHERE ptd.temp_report_id IN (${p})
          ORDER BY ptd.temp_report_id,COALESCE(dt.sort_order,999999),ptd.defect_type_id`,
        ids
      )
    ]);
    tempDeductionRows.push(...deductions);
    tempDefectRows.push(...defects);
  }

  const deductionByReport = mapDetails(deductionRows, reportIds, (row) => ({
    deduction_type_id: Number(row.deduction_type_id),
    deduction_type_code: row.deduction_code,
    deduction_name: row.deduction_name,
    hours: row.hours == null || String(row.hours).trim() === '' || !Number.isFinite(Number(row.hours)) ? null : Number(row.hours)
  }));
  const defectByReport = mapDetails(defectRows, reportIds, (row) => ({
    defect_type_id: Number(row.defect_type_id),
    defect_type_code: row.defect_code,
    defect_name: row.defect_name,
    quantity: row.quantity == null || String(row.quantity).trim() === '' || !Number.isFinite(Number(row.quantity)) ? null : Number(row.quantity)
  }));
  // Resolve temp -> approved report IDs once. Repeated Array.find() inside both
  // detail loops made this O(reports × detail rows) for larger monthly exports.
  const reportIdBySourceTempId = new Map(
    reports
      .filter((report) => Number(report.source_temp_id) > 0)
      .map((report) => [Number(report.source_temp_id), Number(report.id)])
  );
  const tempDeductionByReport = new Map();
  for (const row of tempDeductionRows) {
    const id = reportIdBySourceTempId.get(Number(row.temp_report_id));
    if (!id) continue;
    if (!tempDeductionByReport.has(id)) tempDeductionByReport.set(id, []);
    tempDeductionByReport.get(id).push({
      deduction_type_id: Number(row.deduction_type_id),
      deduction_type_code: row.deduction_code,
      deduction_name: row.deduction_name,
      hours: Number(row.hours) || 0
    });
  }
  const tempDefectByReport = new Map();
  for (const row of tempDefectRows) {
    const id = reportIdBySourceTempId.get(Number(row.temp_report_id));
    if (!id) continue;
    if (!tempDefectByReport.has(id)) tempDefectByReport.set(id, []);
    tempDefectByReport.get(id).push({
      defect_type_id: Number(row.defect_type_id),
      defect_type_code: row.defect_code,
      defect_name: row.defect_name,
      quantity: Number(row.quantity) || 0
    });
  }

  const machineDefectsByLine = groupMachineDefects(machineDefectRows, 'machine_line_id');
  const eventDefectsByEvent = groupMachineDefects(eventDefectRows, 'machine_event_id');
  const machineLinesByReport = new Map();
  for (const line of machineLineRows) {
    const reportId = Number(line.report_id);
    if (!machineLinesByReport.has(reportId)) machineLinesByReport.set(reportId, []);
    machineLinesByReport.get(reportId).push(line);
  }

  const eventByReport = new Map();
  for (const line of machineLineRows) {
    const reportId = Number(line.report_id);
    const eventId = Number(line.machine_event_id);
    if (!eventId) continue;
    if (!eventByReport.has(reportId)) eventByReport.set(reportId, []);
    eventByReport.get(reportId).push(eventId);
  }
  const eventIds = [...new Set([...eventByReport.values()].flat())].filter(Boolean);
  let eventRows = [];
  for (const ids of chunkArray(eventIds, Number(process.env.EXCEL_DETAIL_BATCH_SIZE || 1000))) {
    const p = ids.map(() => '?').join(',');
    const rows = await query(
      `SELECT id,process_id,machine_id,machine_code,product_code,work_date,shift,status,physical_ok_quantity,physical_ng_quantity,physical_counted_output,physical_total_output,machine_time_hours,physical_deduction_hours,maximum_output,standard_output
         FROM machine_production_events
        WHERE status='approved' AND id IN (${p})`,
      ids
    );
    eventRows.push(...rows);
  }
  const eventMap = new Map(eventRows.map((row) => [Number(row.id), row]));

  // Group once instead of scanning every report/event/type list for each process.
  // This keeps bulk export work close to O(rows + processes), even for large months.
  // process_id is the authoritative relation. Do not rely only on the joined
  // process_code text: legacy rows can have NULL/whitespace/case variations,
  // which previously caused approved reports to be silently omitted from Excel.
  const processCodeById = new Map(
    processes.map((process) => [Number(process.id), String(process.process_code || '').trim().toUpperCase()])
  );
  const reportsByProcess = new Map(PROCESS_CODES.map((code) => [code, []]));
  const unassignedReports = [];
  for (const report of reports) {
    const code = processCodeById.get(Number(report.process_id))
      || String(report.process_code || '').trim().toUpperCase();
    const bucket = reportsByProcess.get(code);
    if (bucket) bucket.push(report);
    else unassignedReports.push({
      reportId: Number(report.id),
      processId: Number(report.process_id),
      processCode: report.process_code || null
    });
  }
  // Fail loudly rather than returning a workbook that looks successful while
  // dropping approved rows whose process mapping is inconsistent.
  if (unassignedReports.length) {
    const error = new Error(
      `Có ${unassignedReports.length} báo cáo đã duyệt không ánh xạ được công đoạn để xuất Excel.`
    );
    error.code = 'EXCEL_REPORT_PROCESS_MAPPING_FAILED';
    error.details = unassignedReports.slice(0, 20);
    throw error;
  }

  const physicalEventsByProcess = new Map();
  for (const event of physicalMachineEvents) {
    const key = String(event.process_id);
    if (!physicalEventsByProcess.has(key)) physicalEventsByProcess.set(key, []);
    physicalEventsByProcess.get(key).push(event);
  }

  const deductionTypesByProcess = new Map();
  for (const item of deductionTypes) {
    const key = String(item.process_id);
    if (!deductionTypesByProcess.has(key)) deductionTypesByProcess.set(key, []);
    deductionTypesByProcess.get(key).push(item);
  }

  const defectTypesByProcess = new Map();
  for (const item of defectTypes) {
    const key = String(item.process_id);
    if (!defectTypesByProcess.has(key)) defectTypesByProcess.set(key, []);
    defectTypesByProcess.get(key).push(item);
  }

  const processByCode = new Map(
    processes.map((process) => [String(process.process_code || '').trim().toUpperCase(), process])
  );
  for (const [code, data] of Object.entries(processData)) {
    const process = processByCode.get(code);
    data.processId = process ? Number(process.id) : null;
    data.processName = process?.process_name || code;
    // Seed each page from earlier eligible reports in the same snapshot.
    // No process-global state or client-supplied event IDs.
    const machineAccountingContext = { seenEvents: new Set(), seenDeductionKeys: new Set() };
    const physicalOutputContext = { seenEvents: new Set() };
    // In paged mode, attach each linked event to its first eligible page only.
    // Earlier pages seed seenEvents; never duplicate a shared physical event.
    const pagePhysicalEvents = [];
    if (page && page.afterId > 0 && code === 'GC' && eventIds.length) {
      for (const ids of chunkArray(eventIds, Number(globalThis.process.env.EXCEL_DETAIL_BATCH_SIZE || 1000))) {
        const prior = await query(
          `SELECT DISTINCT ml.machine_event_id
             FROM production_report_machine_lines ml
             JOIN production_reports pr ON pr.id=ml.report_id
            WHERE pr.id <= ? AND pr.process_id = ?
              AND pr.work_date >= ? AND pr.work_date < ?
              AND LOWER(TRIM(COALESCE(pr.status, ''))) = 'approved'
              AND UPPER(COALESCE(pr.operation_mode, '')) = 'MACHINE'
              AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(pr.id AS CHAR))
              AND ml.machine_event_id IN (${ids.map(() => '?').join(',')})`,
          [page.afterId, data.processId, start, next, ...ids]
        );
        for (const row of prior) {
          const id = Number(row.machine_event_id);
          if (eventMap.has(id)) {
            machineAccountingContext.seenEvents.add(id);
            physicalOutputContext.seenEvents.add(id);
          }
          if (eventMap.has(id)) machineAccountingContext.seenDeductionKeys.add('EVENT:' + id);
        }
      }
    }
    data.reports = (reportsByProcess.get(code) || [])
      .map((report) => {
        const reportId = Number(report.id);
        const rawMachineLines = machineLinesByReport.get(reportId) || [];
        const machineLines = hydrateMachineLineDefects(rawMachineLines, machineDefectsByLine, eventDefectsByEvent, report.worker_id)
          .map((line) => {
            const event = eventMap.get(Number(line.machine_event_id));
            return {
              ...line,
              // Export-only physical time; do not overwrite the worker participation field.
              excel_machine_time_hours: Number(line.machine_event_id)
                ? (event?.machine_time_hours == null || String(event.machine_time_hours).trim()==='' || !Number.isFinite(Number(event.machine_time_hours)) || Number(event.machine_time_hours)<0 ? null : Number(event.machine_time_hours))
                : (line.machine_time_hours == null || String(line.machine_time_hours).trim() === ''
                  || !Number.isFinite(Number(line.machine_time_hours)) || Number(line.machine_time_hours) < 0
                    ? null : Number(line.machine_time_hours))
            };
          });
        const tempDeductions = tempDeductionByReport.get(reportId) || [];
        const tempDefects = tempDefectByReport.get(reportId) || [];
        const persistedDeductions = deductionByReport.get(reportId) || [];
        const persistedDefects = defectByReport.get(reportId) || [];
        const eventLines = (eventByReport.get(reportId) || []).map((id) => eventMap.get(id)).filter(Boolean);
        // Keep report-level deductions as Worker credit. Physical machine
        // deductions stay under machineAccounting and must not overwrite them.
        const deductions = code === 'GC' ? persistedDeductions : (tempDeductions.length ? tempDeductions : persistedDeductions);
        const reportDefects = code === 'GC' ? persistedDefects : (tempDefects.length ? tempDefects : persistedDefects);
        const defects = resolveReportDefects({
          processCode: code,
          operationMode: report.operation_mode,
          reportDefects,
          machineLines: rawMachineLines,
          machineDefectsByLine
        });
        let machineAccounting = null;
        let gcPhysicalEventOutput = null;
        if (code === 'GC' && String(report.operation_mode || '').toUpperCase() === 'MACHINE') {
          machineAccounting = buildGiaCongMachineAccounting(
            {
              operation_mode: report.operation_mode,
              machineLines,
              total_time: report.total_time,
              actual_time: report.actual_time,
              deduction_time: report.deduction_time
            },
            eventMap,
            machineAccountingContext
          );
          const newEventIds = page
            ? [...new Set(machineLines.map(line => Number(line.machine_event_id))
              .filter(id => Number.isSafeInteger(id) && id > 0
                && !physicalOutputContext.seenEvents.has(id)))]
            : [];
          gcPhysicalEventOutput = calculateGcPhysicalEventOutput(machineLines, eventMap, physicalOutputContext);
          // An invalid batch does not contribute a partial physical audit sheet.
          if (page && gcPhysicalEventOutput.total_output !== null) {
            for (const id of newEventIds) {
              const event = eventMap.get(id);
              if (event && physicalOutputContext.seenEvents.has(id)) {
                pagePhysicalEvents.push(event);
              }
            }
          }
        }
        return {
          ...report,
          // This bulk query reads only approved production_reports rows. Mark each
          // row explicitly so the Desktop export guard can verify its provenance.
          dataSource: 'production_reports',
          isApprovedDatabaseRecord: true,
          deductions,
          machineDeductions: machineAccounting?.deductions || [],
          defects,
          machineLines,
          eventLines,
          machineAccounting,
          gcPhysicalEventOutput
        };
      });
    const processKey = String(data.processId);
    data.physicalMachineEvents = page ? pagePhysicalEvents : (physicalEventsByProcess.get(processKey) || []);
    // The full approved machine ledger is only available on unpaged exports.
    // Explicit provenance prevents a linked-event page from being mistaken for
    // the complete month/process physical ledger.
    data.physicalMachineEventsComplete = !page;
    data.physicalMachineEventsScope = page ? 'PAGE_LINKED_APPROVED_EVENTS' : 'MONTH_APPROVED_EVENTS';
    data.deductionTypes = deductionTypesByProcess.get(processKey) || [];
    data.defectTypes = defectTypesByProcess.get(processKey) || [];
  }

  return { processData, processIds, scope };
}

module.exports = { loadBulkCompanyReports, PROCESS_CODES, resolveReportDefects, _test: { groupMachineDefects, hydrateMachineLineDefects } };