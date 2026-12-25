"use strict";
// Single source of truth for "hours already counted toward the 12-hour daily cap".
//
// Counted hours per report:
//   * GC MACHINE uses independent worker group hours; historical unknowns stay NULL.
//   * every other report           -> parent actual_time.
// Split GC submissions share extra_data.gc_group_request_id; the group is counted once (MAX), so the
// same worker time is not added once per machine child. Approved and pending/need_fix
// temporary reports count; rejected reports do not.
//
// Used by the read endpoint (/api/production-temp/daily-hours) and by every write guard
// (submission pre-check, locked create, temp edit) so the form and the guard can never disagree.

const excludedGcGroup = " AND NOT (p.process_code='GC' AND COALESCE(UPPER(pr.operation_mode),'')='MACHINE' AND (HEX(JSON_UNQUOTE(JSON_EXTRACT(pr.extra_data,'$.gc_group_request_id'))) <=> HEX(?)))";
const buildDailyCountedHoursSql = ({ excludeTempReport = false, excludeGcGroup = false } = {}) => `SELECT COALESCE(SUM(group_hours),0) AS counted_hours, COUNT(*)-COUNT(group_hours) AS unknown_groups FROM (
            SELECT group_key, MAX(counted_hours) AS group_hours FROM (
                SELECT CASE WHEN p.process_code='GC' AND UPPER(COALESCE(pr.operation_mode,''))='MACHINE' AND JSON_TYPE(JSON_EXTRACT(pr.extra_data, '$.gc_group_request_id'))='STRING' AND JSON_UNQUOTE(JSON_EXTRACT(pr.extra_data, '$.gc_group_request_id'))<>''
                    THEN BINARY CONCAT('GC_GROUP:', pr.process_id, ':', JSON_UNQUOTE(JSON_EXTRACT(pr.extra_data, '$.gc_group_request_id')))
                    ELSE CONCAT('APPROVED:', pr.id) END AS group_key,
                    CASE WHEN p.process_code='GC' AND UPPER(pr.operation_mode)='MACHINE'
                        THEN (SELECT CASE WHEN g.worker_total_hours IS NULL OR g.worker_deduction_hours IS NULL OR g.worker_deduction_hours>g.worker_total_hours THEN NULL ELSE g.worker_total_hours-g.worker_deduction_hours END FROM gc_worker_report_groups g WHERE g.worker_id=pr.worker_id AND g.process_id=pr.process_id AND g.work_date=pr.work_date AND g.shift=pr.shift AND HEX(g.gc_group_request_id)=HEX(JSON_UNQUOTE(JSON_EXTRACT(pr.extra_data,'$.gc_group_request_id'))))
                        ELSE pr.actual_time END AS counted_hours
                FROM production_reports pr JOIN processes p ON p.id=pr.process_id
                WHERE pr.worker_id=? AND pr.work_date=? AND pr.status = 'approved'${excludeGcGroup ? excludedGcGroup : ""}
                UNION ALL
                SELECT CASE WHEN p.process_code='GC' AND UPPER(COALESCE(pr.operation_mode,''))='MACHINE' AND JSON_TYPE(JSON_EXTRACT(pr.extra_data, '$.gc_group_request_id'))='STRING' AND JSON_UNQUOTE(JSON_EXTRACT(pr.extra_data, '$.gc_group_request_id'))<>''
                    THEN BINARY CONCAT('GC_GROUP:', pr.process_id, ':', JSON_UNQUOTE(JSON_EXTRACT(pr.extra_data, '$.gc_group_request_id')))
                    ELSE CONCAT('TEMP:', pr.id) END AS group_key,
                    CASE WHEN p.process_code='GC' AND UPPER(pr.operation_mode)='MACHINE'
                        THEN (SELECT CASE WHEN g.worker_total_hours IS NULL OR g.worker_deduction_hours IS NULL OR g.worker_deduction_hours>g.worker_total_hours THEN NULL ELSE g.worker_total_hours-g.worker_deduction_hours END FROM gc_worker_report_groups g WHERE g.worker_id=pr.worker_id AND g.process_id=pr.process_id AND g.work_date=pr.work_date AND g.shift=pr.shift AND HEX(g.gc_group_request_id)=HEX(JSON_UNQUOTE(JSON_EXTRACT(pr.extra_data,'$.gc_group_request_id'))))
                        ELSE pr.actual_time END AS counted_hours
                FROM production_reports_temp pr JOIN processes p ON p.id=pr.process_id
                WHERE pr.worker_id=? AND pr.work_date=?${excludeTempReport ? " AND pr.id <> ?" : ""} AND pr.status IN ('pending','need_fix')${excludeGcGroup ? excludedGcGroup : ""}
            ) daily_rows GROUP BY group_key
        ) daily_groups`;

const isValidWorkDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));

/**
 * @param {(sql: string, params: unknown[]) => Promise<Array<{counted_hours: unknown, unknown_groups: unknown}>>} runQuery
 * @returns {Promise<{knownHours:number, unknownGroups:number, complete:boolean}|null>} known subtotal and completeness, or null for an invalid worker/date
 */
async function queryCountedDailyHoursSummary(runQuery, { workerId, workDate, excludeTempReportId = null, excludeGcGroupRequestId = null } = {}) {
    const worker = Number(workerId);
    const date = String(workDate || "").slice(0, 10);
    if (!Number.isInteger(worker) || worker <= 0 || !isValidWorkDate(date)) return null;
    const exclude = Number(excludeTempReportId);
    const excludeTempReport = Number.isInteger(exclude) && exclude > 0;
    const excludeGcGroup = excludeGcGroupRequestId !== null;
    const params = [worker, date, ...(excludeGcGroup ? [excludeGcGroupRequestId] : []), worker, date, ...(excludeTempReport ? [exclude] : []), ...(excludeGcGroup ? [excludeGcGroupRequestId] : [])];
    const rows = await runQuery(buildDailyCountedHoursSql({ excludeTempReport, excludeGcGroup }), params);
    const knownHours = Number(rows?.[0]?.counted_hours ?? 0);
    const unknownGroups = Number(rows?.[0]?.unknown_groups ?? 0);
    return { knownHours, unknownGroups, complete: unknownGroups === 0 };
}

// Legacy numeric callers receive only the known subtotal, never an inferred machine duration.
async function queryCountedDailyHours(runQuery, options) {
    const summary = await queryCountedDailyHoursSummary(runQuery, options);
    return summary?.knownHours ?? null;
}

module.exports = { buildDailyCountedHoursSql, queryCountedDailyHours, queryCountedDailyHoursSummary, isValidWorkDate };
