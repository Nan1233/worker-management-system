const db = require("../config/db");
const { calculateReportPerformance } = require("./machinePerformanceService");
const { buildCommonProcessMonthlyWorkbook } = require("./commonProcessMonthlyExcelService");
const { getMonthlyTarget } = require("./consolidatedExcelExportService");

const query = (sql, params = []) => new Promise((resolve, reject) => {
    db.query(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
});

const inFlightBuilds = new Map();

const normalizeYearMonth = (value) => {
    const yearMonth = String(value || "").slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) {
        throw new Error("Tháng xuất Excel không hợp lệ");
    }
    return yearMonth;
};

const monthRange = (yearMonth) => {
    const [year, month] = yearMonth.split("-").map(Number);
    const start = `${yearMonth}-01`;
    const nextDate = new Date(year, month, 1);
    const next = `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, "0")}-01`;
    return { start, next };
};

const { buildGiaCongMachineAccounting: buildSharedGiaCongMachineAccounting } = require("./giaCongMachineAccounting");

// Keep monthly export on the same canonical accounting logic as company-data export.
const buildGiaCongMachineAccounting = (report, machineLines, eventMap, context) => {
    const accounting = buildSharedGiaCongMachineAccounting({ ...report, machineLines }, eventMap, context);
    return {
        ...accounting,
        deductions: accounting.deductions.map((item) => ({
            ...item,
            deduction_type_code: item.deduction_code || item.deduction_type_code || ''
        }))
    };
};

const mapDetails = (rows, reportIds, valueMapper) => {
    const result = new Map();
    reportIds.forEach((id) => result.set(Number(id), []));
    rows.forEach((row) => {
        const reportId = Number(row.report_id);
        if (!result.has(reportId)) result.set(reportId, []);
        result.get(reportId).push(valueMapper(row));
    });
    return result;
};

// Read official physical details once per batch, without participant joins or coercion.
const loadPhysicalEventDefects = async (eventIds, read = query) => {
    const ids = [...new Set(eventIds)];
    if (!ids.length) return [];
    const rows = await read(
        `SELECT machine_event_id, defect_type_id, responsible_worker_id, quantity
           FROM machine_production_event_defects
          WHERE machine_event_id IN (${ids.map(() => '?').join(',')})
          ORDER BY machine_event_id, id`, ids);
    if (!Array.isArray(rows)) throw new TypeError('Physical event defect reader returned invalid rows');
    return rows;
};

// Strict canonical decoding is separate from the legacy display parser.
const strictDetailArray = (value, field) => {
    if (value === null) return null;
    let decoded;
    try { decoded = typeof value === 'string' ? JSON.parse(value) : value; }
    catch (cause) { throw Object.assign(new Error('Malformed production JSON: '+field,{cause}),{code:'RECONCILIATION_SOURCE_JSON_INVALID'}); }
    if (!Array.isArray(decoded)) throw Object.assign(new Error('Invalid production detail array: '+field),{code:'RECONCILIATION_SOURCE_JSON_INVALID'});
    return structuredClone(decoded);
};
const strictReportExtra = (value) => {
    if(value===null||value===undefined)return null;
    let decoded;
    try { decoded=typeof value==='string'?JSON.parse(value):value; }
    catch(cause){throw Object.assign(new Error('Malformed production JSON: extra_data',{cause}),{code:'RECONCILIATION_SOURCE_JSON_INVALID'});}
    if(!decoded||typeof decoded!=='object'||Array.isArray(decoded))throw Object.assign(new Error('Invalid production extra_data'),{code:'RECONCILIATION_SOURCE_JSON_INVALID'});
    return structuredClone(decoded);
};
const captureCanonicalDetails = (reports, deductionRows, defectRows, machineLineRows, machineEventRows, physicalEventDefects, machineLineDefects) => ({
    reports: reports.map(report=>({...structuredClone(report),extra_data:strictReportExtra(report.extra_data)})),
    deductions: structuredClone(deductionRows),
    defects: structuredClone(defectRows),
    machineLines: machineLineRows.map(line=>({...structuredClone(line),
        deductions_json: strictDetailArray(line.deductions_json,'deductions_json'),
        defects_json: strictDetailArray(line.defects_json,'defects_json')})),
    machineEvents: structuredClone(machineEventRows),
    physicalEventDefects: structuredClone(physicalEventDefects),
    machineLineDefects: structuredClone(machineLineDefects)
});
// Independent persisted-side reads use the month scope, not expected-side IDs.
const loadCanonicalPersistedRows = async (yearMonth, read = query) => {
    const {start,next}=monthRange(yearMonth);
    const scope = `LOWER(TRIM(COALESCE(pr.status,'')))='approved'
        AND NOT EXISTS (SELECT 1 FROM production_reports split_child
          WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data,'$.split_from_report_id'))=CAST(pr.id AS CHAR))
        AND pr.work_date>=? AND pr.work_date<?`;
    const queries = {
        approvedReports: `SELECT pr.* FROM production_reports pr WHERE ${scope} ORDER BY pr.id`,
        approvedMachineLines: `SELECT ml.* FROM production_report_machine_lines ml
            INNER JOIN production_reports pr ON pr.id=ml.report_id WHERE ${scope} ORDER BY ml.id`,
        persistedDefects: `SELECT d.* FROM production_report_defects d
            INNER JOIN production_reports pr ON pr.id=d.report_id WHERE ${scope} ORDER BY d.id`,
        persistedDeductions: `SELECT d.* FROM production_report_deductions d
            INNER JOIN production_reports pr ON pr.id=d.report_id WHERE ${scope} ORDER BY d.id`,
        linkedMachineEvents: `SELECT pe.* FROM machine_production_events pe WHERE pe.status='approved'
            AND EXISTS (SELECT 1 FROM production_report_machine_lines ml
              INNER JOIN production_reports pr ON pr.id=ml.report_id
              WHERE ml.machine_event_id=pe.id AND ${scope}) ORDER BY pe.id`
    };
    const entries=await Promise.all(Object.entries(queries).map(async ([key,sql])=>{
        const rows=await read(sql,[start,next]);
        if(!Array.isArray(rows))throw Object.assign(new Error('Invalid canonical persisted source: '+key),
            {code:'RECONCILIATION_PRODUCTION_SNAPSHOT_REQUIRED',dataset:key});
        return [key,rows];
    }));
    return Object.fromEntries(entries);
};

// Partial authoritative source projection. Missing independent datasets remain absent.
const buildCanonicalSourceSnapshot = (raw) => {
    const required=['reports','machineLines','deductions','defects','machineEvents','physicalEventDefects','machineLineDefects'];
    for(const key of required)if(!Array.isArray(raw?.[key]))throw Object.assign(new Error('Missing canonical source: '+key),{code:'RECONCILIATION_PRODUCTION_SNAPSHOT_REQUIRED',dataset:key});
    const copy=structuredClone(raw);
    const metric=(row,key)=>{
        if(!Object.hasOwn(row,key)||row[key]===undefined)throw Object.assign(new Error('Missing canonical metric: '+key),{code:'RECONCILIATION_SOURCE_METRIC_REQUIRED'});
        return row[key];
    };
    const detail=(row,kind,type,value)=>({report_id:row.report_id,detail_kind:kind,detail_type_id:row[type],value:metric(row,value)});
    const reports=copy.reports.map(r=>({...r,report_id:r.id,worker_hours:metric(r,'total_time'),worker_deduction_hours:metric(r,'deduction_time')}));
    const machineLines=copy.machineLines.map(l=>({...l,machine_line_id:l.id}));
    const expectedReportDetails=[
        ...copy.deductions.map(r=>detail(r,'DEDUCTION','deduction_type_id','hours')),
        ...copy.defects.map(r=>detail(r,'DEFECT','defect_type_id','quantity'))
    ];
    const persistedByLine=new Map();
    for(const d of copy.machineLineDefects){
        const key=String(d.machine_line_id);
        if(!persistedByLine.has(key))persistedByLine.set(key,[]);
        persistedByLine.get(key).push(d);
    }
    const expectedMachineLineDetails=[];
    for(const line of machineLines){
        const identity={report_id:line.report_id,machine_line_id:line.id,machine_event_id:line.machine_event_id};
        const deductions=strictDetailArray(line.deductions_json,'deductions_json');
        const defects=strictDetailArray(line.defects_json,'defects_json');
        for(const d of deductions??[])expectedMachineLineDetails.push({...detail({...d,report_id:line.report_id},'DEDUCTION','deduction_type_id','hours'),...identity});
        const persisted=persistedByLine.get(String(line.id));
        for(const d of persisted??defects??[])expectedMachineLineDetails.push({...detail({...d,report_id:line.report_id},'DEFECT','defect_type_id','quantity'),...identity});
        persistedByLine.delete(String(line.id));
    }
    if(persistedByLine.size)throw Object.assign(new Error('Unlinked persisted machine defect'),{code:'RECONCILIATION_SOURCE_LINK_INVALID'});
    const observed={};
    const projections={approvedReports:r=>({...r,report_id:r.id,worker_hours:metric(r,'total_time'),worker_deduction_hours:metric(r,'deduction_time')}),
        approvedMachineLines:l=>({...l,machine_line_id:l.id}), persistedDefects:r=>({...r,quantity:metric(r,'quantity')}),
        persistedDeductions:r=>({...r,hours:metric(r,'hours')}), linkedMachineEvents:e=>({...e,event_id:e.id})};
    for(const [key,project] of Object.entries(projections))if(Object.hasOwn(copy,key)){
        if(!Array.isArray(copy[key]))throw Object.assign(new Error('Invalid canonical source: '+key),{code:'RECONCILIATION_PRODUCTION_SNAPSHOT_REQUIRED',dataset:key});
        observed[key]=copy[key].map(project);
    }
    return {...observed,mode:'production',reports,machineLines,deductions:copy.deductions,defects:copy.defects,
        machineEvents:copy.machineEvents.map(e=>({...e,event_id:e.id})),
        expectedReportDetails,expectedMachineLineDetails,expectedPhysicalEventDefects:copy.physicalEventDefects};
};
const loadMonthReports = async (yearMonth, {canonical=false}={}) => {
    const { start, next } = monthRange(yearMonth);
    const reports = await query(
        `SELECT
            pr.*, wg.worker_total_hours AS worker_group_total_hours, wg.worker_deduction_hours AS worker_group_deduction_hours,
            w.worker_code,
            pr.training_percent_snapshot AS training_percent,
            w.position,
            w.department,
            u.full_name,
            p.process_name,
            p.process_code
         FROM production_reports AS pr
         INNER JOIN workers AS w ON w.id = pr.worker_id
         INNER JOIN users AS u ON u.id = w.user_id
         LEFT JOIN processes AS p ON p.id = pr.process_id
         LEFT JOIN gc_worker_report_groups wg ON wg.worker_id=pr.worker_id AND wg.process_id=pr.process_id AND BINARY wg.gc_group_request_id=BINARY JSON_UNQUOTE(JSON_EXTRACT(pr.extra_data, '$.gc_group_request_id'))
         WHERE LOWER(TRIM(COALESCE(pr.status, ''))) = 'approved'
           AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(pr.id AS CHAR))
           AND pr.work_date >= ?
           AND pr.work_date < ?
         ORDER BY pr.work_date, w.worker_code, pr.machine_no, pr.created_at, pr.id`,
        [start, next]
    );

    const reportIds = reports.map((report) => Number(report.id));
    const activeProcesses = await query(
        `SELECT id FROM processes WHERE LOWER(COALESCE(status, 'active')) IN ('active', 'enabled', '1') ORDER BY id`
    );
    const processIds = activeProcesses.map((row) => Number(row.id)).filter(Boolean);
    const processPlaceholders = processIds.map(() => '?').join(',');
    const [deductionTypes, defectTypes] = processIds.length
        ? await Promise.all([
            query(
                `SELECT id, process_id, deduction_code AS code, deduction_name AS name,
                        deduction_code, deduction_name, sort_order
                   FROM deduction_types
                  WHERE process_id IN (${processPlaceholders}) AND status = 'active'
                  ORDER BY process_id, sort_order, id`,
                processIds
            ),
            query(
                `SELECT id, process_id, defect_code AS code, defect_name AS name,
                        defect_code, defect_name, sort_order
                   FROM defect_types
                  WHERE process_id IN (${processPlaceholders}) AND status = 'active'
                  ORDER BY process_id, sort_order, id`,
                processIds
            )
        ])
        : [[], []];

    reports.deductionTypes = deductionTypes;
    reports.defectTypes = defectTypes;
    reports.physicalEventDefects = [];
    if (!reportIds.length) {
        if(canonical) reports.canonicalSource={...captureCanonicalDetails(reports,[],[],[],[],[],[],[]),...await loadCanonicalPersistedRows(yearMonth)};
        return reports;
    }

    const placeholders = reportIds.map(() => "?").join(",");
    const [deductionRows, defectRows, machineLineRows] = await Promise.all([
        query(
            `SELECT prd.report_id, dt.id AS deduction_type_id,
                    dt.deduction_code, dt.deduction_name, prd.hours
             FROM production_report_deductions AS prd
             INNER JOIN deduction_types AS dt ON dt.id = prd.deduction_type_id
             WHERE prd.report_id IN (${placeholders})
             ORDER BY prd.report_id, dt.sort_order, dt.id`,
            reportIds
        ),
        query(
            `SELECT prd.report_id, dt.id AS defect_type_id,
                    dt.defect_code, dt.defect_name, prd.quantity
             FROM production_report_defects AS prd
             INNER JOIN defect_types AS dt ON dt.id = prd.defect_type_id
             WHERE prd.report_id IN (${placeholders})
               ORDER BY prd.report_id, dt.sort_order, dt.id`,
            reportIds
        ),
        query(`SELECT * FROM production_report_machine_lines WHERE report_id IN (${placeholders}) ORDER BY report_id, sort_order, id`, reportIds)
    ]);

    const deductions = mapDetails(deductionRows, reportIds, (row) => ({
        id: Number(row.id ?? row.deduction_type_id),
        deduction_type_id: Number(row.deduction_type_id),
        code: row.code || row.deduction_code || "",
        name: row.name || row.deduction_name || "",
        deduction_code: row.code || row.deduction_code || "",
        deduction_name: row.name || row.deduction_name || "",
        hours: Number(row.hours) || 0
    }));
    const defects = mapDetails(defectRows, reportIds, (row) => ({
        defect_type_id: Number(row.defect_type_id),
        defect_code: row.defect_code || "",
        defect_name: row.defect_name || "",
        quantity: Number(row.quantity) || 0
    }));

    const machineLines = mapDetails(machineLineRows, reportIds, (row) => row);
    const machineEventIds = [...new Set(machineLineRows.map((row) => Number(row.machine_event_id)).filter(Boolean))];
    let machineEventRows = [];
    if (machineEventIds.length) {
        const eventPlaceholders = machineEventIds.map(() => '?').join(',');
        machineEventRows = await query(
            `SELECT id,machine_time_hours,physical_deduction_hours,physical_ng_quantity,physical_ok_quantity,physical_total_output FROM machine_production_events WHERE status='approved' AND id IN (${eventPlaceholders})`,
            machineEventIds
        );
    }
    const machineEventMap = new Map(machineEventRows.map((row) => [Number(row.id), row]));
    const gcReportIds = new Set(reports.filter(report => String(report.process_code || '').trim().toUpperCase() === 'GC').map(report => Number(report.id)));
    const gcEventIds = machineLineRows.filter(line => gcReportIds.has(Number(line.report_id)))
        .map(line => Number(line.machine_event_id)).filter(id => machineEventMap.has(id));
    reports.physicalEventDefects = await loadPhysicalEventDefects(gcEventIds);
    const rawReports=canonical?structuredClone(reports):null;
    // Validate before any permissive accounting/display parser consumes the data.
    if(canonical)captureCanonicalDetails(rawReports,deductionRows,defectRows,machineLineRows,machineEventRows,reports.physicalEventDefects,[]);
    const machineAccountingContext = { seenEvents: new Set(), seenDeductionKeys: new Set() };
    reports.forEach((report) => {
        const id = Number(report.id);
        report.deductions = deductions.get(id) || [];
        report.defects = defects.get(id) || [];
        const lines = (machineLines.get(id) || []).map((line) => {
            const event = machineEventMap.get(Number(line.machine_event_id));
            return {
                ...line,
                excel_machine_time_hours: Number(line.machine_event_id)
                    ? (event?.machine_time_hours == null ? null : Math.max(0, Number(event.machine_time_hours)))
                    : Math.max(0, Number(line.machine_time_hours) || 0)
            };
        });
        report.machineLines = lines;
        Object.assign(report, calculateReportPerformance({ report, machineLines: lines, physicalEvents: machineEventMap }));
        if (String(report.process_code || '').toUpperCase() === 'GC' && String(report.operation_mode || '').toUpperCase() === 'MACHINE') {
            report.eventLines = [...new Set(lines.map(line => Number(line.machine_event_id)).filter(Boolean))]
                .map(eventId => machineEventMap.get(eventId)).filter(Boolean);
            report.machineAccounting = buildGiaCongMachineAccounting(report, machineEventMap, machineAccountingContext);
            // Keep worker deductions intact; physical deductions belong to machine accounting.
            report.machineDeductions = report.machineAccounting.deductions;
        }
    });

    // Prefer persisted machine-line defects for Gia công, not report-level aggregates.
    const gcLineIds = reports
        .filter((report) => canonical || String(report.process_code || '').trim().toUpperCase() === 'GC')
        .flatMap((report) => report.machineLines || [])
        .map((line) => Number(line.id))
        .filter((id) => Number.isInteger(id) && id > 0);
    const defectsByLineId = new Map();
    const rawLineDefects=[];
    for (let offset = 0; offset < gcLineIds.length; offset += 400) {
        const ids = gcLineIds.slice(offset, offset + 400);
        const lineDefects = await query(
            `SELECT machine_line_id, defect_type_id, defect_code, defect_name, quantity
               FROM production_report_machine_defects
              WHERE machine_line_id IN (${ids.map(() => '?').join(',')}) 
              ORDER BY machine_line_id, id`,
            ids
        );
        for (const item of lineDefects) {
            if(canonical) rawLineDefects.push(item);
            // Preserve existing display behavior; canonical source retains zero rows.
            if(!(Number(item.quantity)>0)) continue;
            const key = Number(item.machine_line_id);
            if (!defectsByLineId.has(key)) defectsByLineId.set(key, []);
            defectsByLineId.get(key).push({
                defect_type_id: Number(item.defect_type_id),
                defect_code: item.defect_code || '',
                defect_name: item.defect_name || '',
                quantity: Number(item.quantity) || 0
            });
        }
    }
    for (const report of reports) {
        if (String(report.process_code || '').trim().toUpperCase() !== 'GC') continue;
        for (const line of report.machineLines || []) {
            const persisted = defectsByLineId.get(Number(line.id));
            if (persisted?.length) line.defects = persisted;
        }
    }
    if(canonical) reports.canonicalSource={...captureCanonicalDetails(rawReports,deductionRows,defectRows,machineLineRows,machineEventRows,reports.physicalEventDefects,rawLineDefects),...await loadCanonicalPersistedRows(yearMonth)};
    reports.deductionTypes = deductionTypes;
    reports.defectTypes = defectTypes;
    return reports;
};

const buildMonthlyWorkbookInternal = async (yearMonth) => {
    const reports = await loadMonthReports(yearMonth);
    const result = await buildCommonProcessMonthlyWorkbook(reports, yearMonth, {
        deductionTypes: reports.deductionTypes || [],
        defectTypes: reports.defectTypes || [],
        physicalEventDefects: reports.physicalEventDefects
    });

    if (process.env.KTC_DEBUG_EXPORTS === "true") console.log("[KTC] Monthly Excel updated", { archivePath: result.archivePath, layout: result.layout });
    return {
        path: result.archivePath,
        fileName: result.fileName,
        reportCount: result.reportCount,
        url: null
    };
};

const buildMonthlyWorkbook = async (value) => {
    const yearMonth = normalizeYearMonth(value);
    if (inFlightBuilds.has(yearMonth)) return inFlightBuilds.get(yearMonth);

    const promise = buildMonthlyWorkbookInternal(yearMonth)
        .finally(() => inFlightBuilds.delete(yearMonth));
    inFlightBuilds.set(yearMonth, promise);
    return promise;
};

const scheduleMonthlyRebuild = (dates, requestedBy = null) => {
    const queue = require('./excelExportJobQueue');
    return queue.enqueueMonthlyDates(dates, requestedBy);
};

const getMonthlyFile = (dateOrMonth) => {
    const yearMonth = normalizeYearMonth(dateOrMonth);
    return getMonthlyTarget(yearMonth, { stageFolder: 'BC công đoạn' });
};

module.exports = {
    buildMonthlyWorkbook,
    scheduleMonthlyRebuild,
    getMonthlyFile,
    loadMonthReports,
    buildCanonicalSourceSnapshot,
    __test: { loadCanonicalPersistedRows, loadPhysicalEventDefects, strictDetailArray, captureCanonicalDetails, strictReportExtra }
};
