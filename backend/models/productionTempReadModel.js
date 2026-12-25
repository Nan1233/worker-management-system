const db = require("../config/db");
const { mergeDefects, normalizeDeductions, workerDeclaredDefects } = require("../utils/reportDetailNormalizer");
const { query } = require("./productionTempModelShared");
const { paginationMeta } = require("../utils/paginationMeta");
const { validProcessQuantity, quantityUnits } = require("../../shared/productionMetricPrimitives.cjs");
function ngDetailFields(report, defects) {
    const can = Number(report.process_id) === 8 || String(report.process_code || "").trim().toUpperCase() === "CAN";
    const rows = defects || [];
    if (can) {
        const units = rows.every(row => validProcessQuantity(row.quantity, "CAN")) ? rows.reduce((sum,row) => sum + quantityUnits(row.quantity,"CAN"),0) : NaN;
        const total = validProcessQuantity(report.tt_ng,"CAN") ? quantityUnits(report.tt_ng,"CAN") : NaN;
        return {ng_detail_total:Number.isSafeInteger(units)?units/100:null,ng_unclassified:Number.isSafeInteger(units)&&Number.isSafeInteger(total)?Math.max(0,total-units)/100:null,ng_detail_complete:Number.isSafeInteger(units)&&units===total};
    }
    const detail = rows.reduce((sum,row)=>sum+Math.max(0,Math.trunc(Number(row.quantity)||0)),0);
    const total = Math.max(0,Math.trunc(Number(report.tt_ng)||0));
    return {ng_detail_total:detail,ng_unclassified:Math.max(0,total-detail),ng_detail_complete:detail===total};
}


// Match the persisted logical identity used by the create model. Legacy
// rows without a key retain the null-safe machine/product fallback.
const pendingDuplicateCountSql = `(SELECT COUNT(*) FROM production_reports_temp dup
    WHERE dup.status IN ('pending','need_fix')
      AND dup.worker_id=pr.worker_id AND dup.process_id=pr.process_id
      AND dup.work_date=pr.work_date AND dup.shift=pr.shift
      AND ((pr.logical_duplicate_key IS NOT NULL AND dup.logical_duplicate_key=pr.logical_duplicate_key)
        OR ((pr.logical_duplicate_key IS NULL OR dup.logical_duplicate_key IS NULL)
          AND dup.machine_no <=> pr.machine_no AND dup.product_name <=> pr.product_name)))`;

function attachDuplicateFlag(row) {
    const count = Number(row.duplicate_count);
    return { ...row, duplicate_count: count, is_duplicate: count > 1 ? 1 : 0 };
}

function buildListFilters(managerId, filters, isAdmin, statusSql) {
    const conditions = [statusSql];
    const params = [];
    if (!isAdmin && managerId) {
        conditions.push("EXISTS (SELECT 1 FROM manager_processes mp_scope WHERE mp_scope.process_id = pr.process_id AND mp_scope.manager_id = ?)");
        params.push(managerId);
    }
    const dateFrom = filters.date_from || filters.dateFrom;
    const dateTo = filters.date_to || filters.dateTo;
    if (dateFrom) { conditions.push("pr.work_date >= ?"); params.push(dateFrom); }
    if (dateTo) { conditions.push("pr.work_date < DATE_ADD(?, INTERVAL 1 DAY)"); params.push(dateTo); }
    if (filters.work_date) { conditions.push("DATE(pr.work_date) = ?"); params.push(filters.work_date); }
    if (filters.process_id) { conditions.push("pr.process_id = ?"); params.push(Number(filters.process_id)); }
    if (filters.process_name) { conditions.push("p.process_name = ?"); params.push(String(filters.process_name).trim()); }
    if (filters.shift) { conditions.push("pr.shift = ?"); params.push(String(filters.shift).trim()); }
    if (filters.worker_id) { conditions.push("pr.worker_id = ?"); params.push(Number(filters.worker_id)); }
    if (filters.search) {
        const search = String(filters.search).trim();
        if (search) {
            const q = `%${search}%`;
            conditions.push("(w.worker_code LIKE ? OR u.full_name LIKE ? OR pr.machine_no LIKE ? OR pr.product_name LIKE ? OR p.process_name LIKE ?)");
            params.push(q, q, q, q, q);
        }
    }
    return { conditions, params };
}

function normalizeUtcTimestamp(value) {
    if (!value) return value;
    const text = String(value).trim();
    if (!text) return value;
    if (/[zZ]|[+-]\\d{2}:?\\d{2}$/.test(text)) return text;
    if (!/^\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?$/.test(text)) return value;
    return `${text.replace(" ", "T")}Z`;
}

function normalizeReportTimestamps(report) {
    if (!report) return report;
    return { ...report, created_at: normalizeUtcTimestamp(report.created_at), updated_at: normalizeUtcTimestamp(report.updated_at) };
}

async function getProcessOptions(managerId, isAdmin) {
    if (isAdmin || !managerId) return query(db, `SELECT p.id, p.process_code, p.process_name FROM processes p WHERE p.status = 'active' ORDER BY p.process_name`);
    return query(db, `SELECT p.id, p.process_code, p.process_name FROM processes p WHERE p.status = 'active' AND EXISTS (SELECT 1 FROM manager_processes mp WHERE mp.process_id = p.id AND mp.manager_id = ?) ORDER BY p.process_name`, [managerId]);
}

async function getPreviousPendingCount(managerId, isAdmin) {
    if (isAdmin || !managerId) return 0;
    const rows = await query(db, `SELECT COUNT(*) AS total FROM production_reports_temp pr WHERE pr.status IN ('pending','need_fix') AND EXISTS (SELECT 1 FROM manager_processes mp WHERE mp.process_id = pr.process_id AND mp.manager_id = ?)`, [managerId]);
    return Number(rows?.[0]?.total || 0);
}

async function getTempMachineLines(id) {
    return query(db, `SELECT ml.* FROM production_temp_machine_lines ml WHERE ml.temp_report_id = ? ORDER BY ml.id`, [id]);
}

function parseDefectsJson(value) {
    if (Array.isArray(value)) return value;
    if (value === null || value === undefined || value === "") return [];
    try {
        const parsed = typeof value === "string" ? JSON.parse(value) : value;
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        return [];
    }
}

function normalizeMachineDefect(item, processId) {
    const can = Number(processId) === 8;
    return {
        id: item?.id ?? null,
        defect_type_id: Number(item?.defect_type_id ?? item?.defect_id ?? 0) || null,
        defect_code: String(item?.defect_code ?? "").trim(),
        defect_name: String(item?.defect_name ?? "").trim(),
        quantity: can ? (validProcessQuantity(item?.quantity ?? item?.qty ?? 0, "CAN") ? quantityUnits(item?.quantity ?? item?.qty ?? 0, "CAN") / 100 : null) : Math.max(0, Math.trunc(Number(item?.quantity ?? item?.qty ?? 0) || 0)),
    };
}

function getJsonMachineDefects(line, processId) {
    return parseDefectsJson(line?.defects_json)
        .map((item) => normalizeMachineDefect(item, processId))
        .filter((item) => item.quantity > 0);
}

function mergeMachineDefects(lines, defects, eventDefects, processId) {
    const byLine = new Map();
    for (const defect of defects || []) {
        const key = Number(defect.machine_line_id);
        if (!byLine.has(key)) byLine.set(key, []);
        byLine.get(key).push(defect);
    }
    const byEvent = new Map();
    for (const defect of eventDefects || []) {
        const key = Number(defect.machine_event_id);
        if (!byEvent.has(key)) byEvent.set(key, []);
        byEvent.get(key).push(defect);
    }
    return (lines || []).map((line) => {
        const childDefects = byLine.get(Number(line.id)) || [];
        const eventChildDefects = byEvent.get(Number(line.machine_event_id)) || [];
        return {
            ...line,
            defects: childDefects.length ? childDefects : (eventChildDefects.length ? eventChildDefects : getJsonMachineDefects(line, processId)),
        };
    });
}

function enrichMachineLines(lines, processId) {
    return (lines || []).map((line) => ({
        ...line,
        defects: getJsonMachineDefects(line, processId),
    }));
}


// KPI inputs of a machine-line report. GC machine reports intentionally store actual_time/total_time = 0 on the
// parent row and keep the real time and the per-line standard on production_temp_machine_lines, so every consumer
// (pending list and detail) must derive them from the lines the same way, otherwise the list shows TT định mức = 0
// and năng suất = 0% while the detail shows real figures.
function deriveMachineKpiFields(row, machineLines) {
    const lines = Array.isArray(machineLines) ? machineLines : [];
    if (lines.length && (Number(row.process_id) === 1 || String(row.process_code || "").trim().toUpperCase() === "GC")) {
        const sum = key => {
            const values = lines.map(line => line[key]);
            return values.every(value => value != null && String(value).trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0)
                ? values.reduce((total, value) => total + Number(value), 0) : null;
        };
        const actual = sum("actual_time_hours");
        const target = sum("maximum_output");
        return {
            actual_time: actual,
            total_time: sum("machine_time_hours"),
            deduction_time: sum("deduction_time_hours"),
            tt_dinh_muc: target,
            standard_output: row.standard_output,
            standard_missing_lines: lines.filter(line => !(Number(line.standard_output) > 0)).length
        };
    }
    // Accumulate each metric in its original line order, with the same
    // per-line coercion and rounding semantics, in one traversal.
    let machineLineTime = 0;
    let machineLineDeductionTime = 0;
    let machineLineActualTime = 0;
    let machineLineStandardTime = 0;
    let linesMissingStandard = 0;
    for (const line of lines) {
        const machineHours = Math.max(0, Number(line.machine_time_hours) || 0);
        const deductionHours = Math.max(0, Number(line.deduction_time_hours) || 0);
        const actualHours = Math.max(0, machineHours - deductionHours);
        const standard = Math.max(0, Number(line.standard_output) || 0);
        machineLineTime += machineHours;
        machineLineDeductionTime += deductionHours;
        machineLineActualTime += actualHours;
        machineLineStandardTime += actualHours > 0 && standard > 0 ? actualHours * standard : 0;
        if (actualHours > 0 && standard <= 0) linesMissingStandard += 1;
    }
    const parentActualTime = Math.max(0, Number(row.actual_time) || 0);
    const parentTotalTime = Math.max(0, Number(row.total_time) || 0);
    const parentDeductionTime = Math.max(0, Number(row.deduction_time) || 0);
    const parentStandardOutput = Math.max(0, Number(row.standard_output) || 0);
    const actualTime = parentActualTime > 0 ? parentActualTime : (machineLineActualTime > 0 ? machineLineActualTime : parentActualTime);
    const totalTime = parentTotalTime > 0 ? parentTotalTime : (machineLineTime > 0 ? machineLineTime : parentTotalTime);
    const deductionTime = parentDeductionTime > 0 ? parentDeductionTime : machineLineDeductionTime;
    const ttDinhMuc = Number(row.tt_dinh_muc) > 0
        ? Number(row.tt_dinh_muc)
        : (machineLineStandardTime > 0 ? machineLineStandardTime : (parentStandardOutput > 0 && actualTime > 0 ? parentStandardOutput * actualTime : 0));
    const standardOutput = parentStandardOutput > 0 ? parentStandardOutput : (machineLineActualTime > 0 ? machineLineStandardTime / machineLineActualTime : 0);
    // Lines that ran but have no usable standard: the UI must say "thiếu định mức" instead of a misleading 0%.
    return {
        actual_time: actualTime,
        total_time: totalTime,
        deduction_time: deductionTime,
        tt_dinh_muc: ttDinhMuc,
        standard_output: standardOutput,
        standard_missing_lines: linesMissingStandard
    };
}

async function attachPendingChildren(items) {
    if (!items?.length) return items || [];
    const ids = items.map((item) => Number(item.id)).filter((id) => Number.isInteger(id) && id > 0);
    if (!ids.length) return items;
    const placeholders = ids.map(() => "?").join(",");
    const [defects, deductions, machineLines] = await Promise.all([
        query(db, `SELECT d.id,d.temp_report_id,d.defect_type_id,dt.defect_code,dt.defect_name,d.quantity FROM production_temp_defects d LEFT JOIN defect_types dt ON dt.id=d.defect_type_id WHERE d.temp_report_id IN (${placeholders}) ORDER BY d.temp_report_id,COALESCE(dt.sort_order,999999),d.id`, ids),
        query(db, `SELECT d.id,d.temp_report_id,d.deduction_type_id,dt.deduction_code,dt.deduction_name,d.hours FROM production_temp_deductions d LEFT JOIN deduction_types dt ON dt.id=d.deduction_type_id WHERE d.temp_report_id IN (${placeholders}) ORDER BY d.temp_report_id,COALESCE(dt.sort_order,999999),d.id`, ids),
        query(db, `SELECT ml.* FROM production_temp_machine_lines ml WHERE ml.temp_report_id IN (${placeholders}) ORDER BY ml.temp_report_id,ml.id`, ids)
    ]);
    const byDefect = new Map();
    const byDeduction = new Map();
    const byMachine = new Map();
    for (const row of defects || []) { const id = Number(row.temp_report_id); if (!byDefect.has(id)) byDefect.set(id, []); byDefect.get(id).push(row); }
    for (const row of deductions || []) { const id = Number(row.temp_report_id); if (!byDeduction.has(id)) byDeduction.set(id, []); byDeduction.get(id).push(row); }
    for (const row of machineLines || []) { const id = Number(row.temp_report_id); if (!byMachine.has(id)) byMachine.set(id, []); byMachine.get(id).push(row); }
    return items.map((item) => {
        const defectsForReport = byDefect.get(Number(item.id)) || [];
        const deductionsForReport = byDeduction.get(Number(item.id)) || [];
        const machinesForReport = enrichMachineLines(byMachine.get(Number(item.id)) || [], item.process_id);
        const ngFields = ngDetailFields(item, defectsForReport);
        return normalizeReportTimestamps({
            ...item,
            ...(machinesForReport.length ? deriveMachineKpiFields(item, machinesForReport) : {}),
            defects: defectsForReport,
            deductions: normalizeDeductions(deductionsForReport),
            machine_lines: machinesForReport,
            ...ngFields
        });
    });
}

module.exports = {
    deriveMachineKpiFields,
    async getPending(managerId, filters = {}, isAdmin = false) {
        const { page = 1, page_size: pageSize = 20, offset = 0 } = filters.pagination || {};
        const { conditions, params } = buildListFilters(managerId, filters, isAdmin, "pr.status IN ('pending','need_fix')");
        const where = conditions.join(" AND ");
        const includeMeta = filters.include_meta !== false && filters.include_meta !== 0;
        const [countRows, items, processes, previousCount] = await Promise.all([
            query(db, `SELECT COUNT(*) AS total FROM production_reports_temp pr JOIN workers w ON pr.worker_id=w.id JOIN users u ON w.user_id=u.id JOIN processes p ON pr.process_id=p.id WHERE ${where}`, params),
            query(db, `SELECT pr.*,w.user_id,w.worker_code,u.full_name,p.process_name,p.process_code,${pendingDuplicateCountSql} AS duplicate_count FROM production_reports_temp pr JOIN workers w ON pr.worker_id=w.id JOIN users u ON w.user_id=u.id JOIN processes p ON pr.process_id=p.id WHERE ${where} ORDER BY pr.work_date DESC, pr.created_at ASC, pr.id ASC LIMIT ? OFFSET ?`, [...params, pageSize, offset]),
            includeMeta ? getProcessOptions(managerId, isAdmin) : Promise.resolve([]),
            includeMeta ? getPreviousPendingCount(managerId, isAdmin) : Promise.resolve(0)
        ]);
        const enrichedItems = await attachPendingChildren(items.map(attachDuplicateFlag));
        return { items: enrichedItems, pagination: paginationMeta({page,pageSize,total:Number(countRows?.[0]?.total||0)}), processes, previous_count: previousCount };
    },
    async getApproved(managerId, filters = {}, isAdmin = false) {
        const { page = 1, page_size: pageSize = 20, offset = 0 } = filters.pagination || {};
        const { conditions, params } = buildListFilters(managerId, filters, isAdmin, "pr.status = 'approved' AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(pr.id AS CHAR))");
        const where = conditions.join(" AND ");
        const [countRows, items, processes] = await Promise.all([
            query(db, `SELECT COUNT(*) AS total FROM production_reports pr JOIN workers w ON pr.worker_id=w.id JOIN users u ON w.user_id=u.id JOIN processes p ON pr.process_id=p.id WHERE ${where}`, params),
            query(db, `SELECT pr.*,w.worker_code,u.full_name,p.process_name,p.process_code FROM production_reports pr JOIN workers w ON pr.worker_id=w.id JOIN users u ON w.user_id=u.id JOIN processes p ON pr.process_id=p.id WHERE ${where} ORDER BY pr.approved_at DESC, pr.id DESC LIMIT ? OFFSET ?`, [...params, pageSize, offset]),
            getProcessOptions(managerId, isAdmin)
        ]);
        const ids = items.map((item) => Number(item.id)).filter((id) => Number.isInteger(id) && id > 0);
        let enrichedItems = items;
        if (ids.length) {
            const placeholders = ids.map(() => "?").join(",");
            const machineLines = await query(db, `SELECT ml.* FROM production_report_machine_lines ml WHERE ml.report_id IN (${placeholders}) ORDER BY ml.report_id,ml.id`, ids);
            const byReport = new Map();
            for (const line of machineLines || []) {
                const id = Number(line.report_id);
                if (!byReport.has(id)) byReport.set(id, []);
                byReport.get(id).push(line);
            }
            enrichedItems = items.map((item) => {
                const lines = enrichMachineLines(byReport.get(Number(item.id)) || [], item.process_id);
                return normalizeReportTimestamps({
                    ...item,
                    ...(lines.length ? deriveMachineKpiFields(item, lines) : {}),
                    machine_lines: lines,
                    training_percent: item.training_percent_snapshot ?? item.training_percent
                });
            });
        }
        return { items: enrichedItems, pagination: paginationMeta({page,pageSize,total:Number(countRows?.[0]?.total||0)}), processes };
    },
    async getDates(managerId = null) {
        if (managerId) return query(db, `SELECT DISTINCT DATE(pr.work_date) AS date FROM production_reports_temp pr WHERE pr.status IN ('pending','need_fix') AND EXISTS (SELECT 1 FROM manager_processes mp WHERE mp.process_id=pr.process_id AND mp.manager_id=?) ORDER BY date DESC`, [managerId]);
        return query(db, `SELECT DISTINCT DATE(work_date) AS date FROM production_reports_temp WHERE status IN ('pending','need_fix') ORDER BY date DESC`);
    },
    async getByDate(date, managerId = null) {
        const params = [date];
        const scope = managerId
            ? "AND EXISTS (SELECT 1 FROM manager_processes mp WHERE mp.process_id=pr.process_id AND mp.manager_id=?)"
            : "";
        if (managerId) params.push(managerId);
        const rows = await query(db, `SELECT pr.*,w.worker_code,u.full_name,p.process_name,
                                ${pendingDuplicateCountSql} AS duplicate_count
                           FROM production_reports_temp pr
                           JOIN workers w ON pr.worker_id=w.id
                           JOIN users u ON w.user_id=u.id
                           JOIN processes p ON pr.process_id=p.id
                          WHERE pr.work_date=? AND pr.status IN ('pending','need_fix') ${scope}
                          ORDER BY pr.created_at ASC`, params);
        return rows.map(attachDuplicateFlag);
    },
    // options.skipChildRows: the caller supplies its own defects/deductions (edit payload) and does not read these two
    // child lists, so they are not fetched (two fewer TiDB subrequests on Cloudflare Workers).
    async getDetail(id, options = {}) {
        const rows=await query(db,`SELECT pr.*,w.worker_code,u.full_name,p.process_name,p.process_code,reviewer.full_name AS reviewer_name FROM production_reports_temp pr LEFT JOIN workers w ON pr.worker_id=w.id LEFT JOIN users u ON w.user_id=u.id LEFT JOIN processes p ON pr.process_id=p.id LEFT JOIN users reviewer ON reviewer.id=pr.reviewed_by WHERE pr.id=? LIMIT 1`,[id]);
        if(rows[0]){
            const [defects,deductions,machineLines]=await Promise.all([
                options.skipChildRows===true?Promise.resolve([]):query(db,`SELECT d.id,d.defect_type_id,dt.defect_code,dt.defect_name,d.quantity FROM production_temp_defects d LEFT JOIN defect_types dt ON dt.id=d.defect_type_id WHERE d.temp_report_id=? ORDER BY COALESCE(dt.sort_order,999999),d.id`,[id]),
                options.skipChildRows===true?Promise.resolve([]):query(db,`SELECT d.id,d.deduction_type_id,dt.deduction_code,dt.deduction_name,d.hours FROM production_temp_deductions d LEFT JOIN deduction_types dt ON dt.id=d.deduction_type_id WHERE d.temp_report_id=? ORDER BY COALESCE(dt.sort_order,999999),d.id`,[id]),
                getTempMachineLines(id)
            ]);
            const ngFields = ngDetailFields(rows[0], (defects || []));
            // Machine-based pending reports keep their authoritative time and
            // standard snapshots on production_temp_machine_lines. The parent
            // row can have standard_output=0 for multi-machine reports, so
            // enrich the detail response from those saved line snapshots.
            const enrichedMachineLines = mergeMachineDefects(machineLines,[],[],rows[0].process_id);
            const kpiFields=deriveMachineKpiFields(rows[0],enrichedMachineLines);
            const enriched={...rows[0],...kpiFields,machine_lines:enrichedMachineLines};
            return normalizeReportTimestamps({...enriched,defects:mergeDefects(rows[0],defects,machineLines),worker_defects:workerDeclaredDefects(defects,rows[0]),deductions:normalizeDeductions(deductions),...ngFields});
        }

        const approvedRows=await query(db,`SELECT pr.*,w.worker_code,u.full_name,p.process_name,p.process_code,reviewer.full_name AS reviewer_name FROM production_reports pr LEFT JOIN workers w ON pr.worker_id=w.id LEFT JOIN users u ON w.user_id=u.id LEFT JOIN processes p ON pr.process_id=p.id LEFT JOIN users reviewer ON reviewer.id=pr.reviewed_by WHERE pr.id=? AND pr.status='approved' LIMIT 1`,[id]);
        if(!approvedRows[0]) return null;
        const approved=approvedRows[0];
        const [defects, deductions, machineLines] = await Promise.all([
            query(db,`SELECT d.id,d.defect_type_id,dt.defect_code,dt.defect_name,d.quantity FROM production_report_defects d LEFT JOIN defect_types dt ON dt.id=d.defect_type_id WHERE d.report_id=? ORDER BY COALESCE(dt.sort_order,999999),d.id`,[id]).catch(e => { console.warn('APPROVED DETAIL DEFECT FALLBACK:',e?.message||e); return []; }),
            query(db,`SELECT d.id,d.deduction_type_id,dt.deduction_code,dt.deduction_name,d.hours FROM production_report_deductions d LEFT JOIN deduction_types dt ON dt.id=d.deduction_type_id WHERE d.report_id=? ORDER BY COALESCE(dt.sort_order,999999),d.id`,[id]).catch(e => { console.warn('APPROVED DETAIL DEDUCTION FALLBACK:',e?.message||e); return []; }),
            query(db,`SELECT ml.* FROM production_report_machine_lines ml WHERE ml.report_id=? ORDER BY ml.id`,[id]).catch(e => { console.warn('APPROVED DETAIL MACHINE FALLBACK:',e?.message||e); return []; })
        ]);
        const ngFields = ngDetailFields(approved, (defects || []));
        const enrichedMachineLines = mergeMachineDefects(machineLines,[],[],approved.process_id);
        const kpiFields = deriveMachineKpiFields(approved, enrichedMachineLines);
        return normalizeReportTimestamps({...approved,...(enrichedMachineLines.length ? kpiFields : {}),defects:mergeDefects(approved,defects,machineLines),worker_defects:workerDeclaredDefects(defects,approved),deductions:normalizeDeductions(deductions),machine_lines:enrichedMachineLines,...ngFields,report_type:'approved'});
    },
    async canManageReport(reportId, managerId, isAdmin=false) {
        if(isAdmin) return true;
        const rows=await query(db,`SELECT 1 FROM production_reports_temp pr WHERE pr.id=? AND EXISTS (SELECT 1 FROM manager_processes mp WHERE mp.process_id=pr.process_id AND mp.manager_id=?) LIMIT 1`,[reportId,managerId]);
        if(rows.length) return true;
        const approvedRows=await query(db,`SELECT 1 FROM production_reports pr WHERE pr.id=? AND pr.status='approved' AND EXISTS (SELECT 1 FROM manager_processes mp WHERE mp.process_id=pr.process_id AND mp.manager_id=?) LIMIT 1`,[reportId,managerId]);
        return approvedRows.length>0;
    }
};