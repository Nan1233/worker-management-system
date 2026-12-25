"use strict";
// Read only one worker/day. Resolve GC identity in JS to avoid TiDB JSON/binary
// correlated-subquery pushdown failures. Keep approved/pending scope and NULL.
const buildDailyCountedHoursSql = ({ excludeTempReport = false } = {}) => `SELECT 'APPROVED' AS report_source, pr.id, pr.process_id, pr.shift, p.process_code, pr.operation_mode, pr.actual_time, pr.extra_data
 FROM production_reports pr JOIN processes p ON p.id=pr.process_id
 WHERE pr.worker_id=? AND pr.work_date=? AND pr.status = 'approved'
 UNION ALL
 SELECT 'TEMP' AS report_source, pr.id, pr.process_id, pr.shift, p.process_code, pr.operation_mode, pr.actual_time, pr.extra_data
 FROM production_reports_temp pr JOIN processes p ON p.id=pr.process_id
 WHERE pr.worker_id=? AND pr.work_date=?${excludeTempReport ? " AND pr.id <> ?" : ""} AND pr.status IN ('pending','need_fix')`;
const groupSql = 'SELECT process_id, shift, HEX(gc_group_request_id) AS group_hex, worker_total_hours, worker_deduction_hours FROM gc_worker_report_groups WHERE worker_id=? AND work_date=?';
const isValidWorkDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
const hex = value => Buffer.from(value, 'utf8').toString('hex').toUpperCase();
const groupId = extra => {
    try {
        const data = typeof extra === 'string' || Buffer.isBuffer(extra) ? JSON.parse(String(extra)) : extra;
        return typeof data?.gc_group_request_id === 'string' && data.gc_group_request_id !== '' ? data.gc_group_request_id : null;
    } catch { return null; }
};
const numeric = value => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
const scopeKey = (process, shift, id) => JSON.stringify([String(process), String(shift), id]);
async function queryCountedDailyHoursSummary(runQuery, { workerId, workDate, excludeTempReportId = null, excludeGcGroupRequestId = null } = {}) {
    const worker = Number(workerId), date = String(workDate || "").slice(0, 10);
    if (!Number.isInteger(worker) || worker <= 0 || !isValidWorkDate(date)) return null;
    const exclude = Number(excludeTempReportId);
    const excludeTempReport = Number.isInteger(exclude) && exclude > 0;
    const rows = await runQuery(buildDailyCountedHoursSql({excludeTempReport}), [worker,date,worker,date,...(excludeTempReport ? [exclude] : [])]);
    const isGc = row => row.process_code === 'GC' && String(row.operation_mode || '').toUpperCase() === 'MACHINE';
    const groups = new Map();
    if (rows.some(row => isGc(row) && groupId(row.extra_data) !== null)) {
        for (const g of await runQuery(groupSql,[worker,date])) {
            const total = numeric(g.worker_total_hours), deduction = numeric(g.worker_deduction_hours);
            groups.set(scopeKey(g.process_id,g.shift,String(g.group_hex).toUpperCase()), total === null || deduction === null || deduction > total ? null : total-deduction);
        }
    }
    const excluded = excludeGcGroupRequestId === null ? null : hex(excludeGcGroupRequestId);
    const counted = new Map();
    for (const row of rows) {
        const gc = isGc(row), id = gc ? groupId(row.extra_data) : null, keyHex = id === null ? null : hex(id);
        if (gc && excluded !== null && keyHex === excluded) continue;
        const key = keyHex === null ? JSON.stringify([row.report_source,String(row.id)]) : JSON.stringify(['GC_GROUP',String(row.process_id),keyHex]);
        const hours = gc ? (keyHex === null ? null : groups.get(scopeKey(row.process_id,row.shift,keyHex)) ?? null) : numeric(row.actual_time);
        const previous = counted.get(key);
        counted.set(key, previous == null ? hours : hours == null ? previous : Math.max(previous,hours));
    }
    let knownHours=0, unknownGroups=0;
    for (const hours of counted.values()) { if(hours === null) unknownGroups++; else knownHours+=hours; }
    return {knownHours,unknownGroups,complete:unknownGroups===0};
}
async function queryCountedDailyHours(runQuery, options) {
    const summary = await queryCountedDailyHoursSummary(runQuery, options);
    return summary?.knownHours ?? null;
}
module.exports = { buildDailyCountedHoursSql, queryCountedDailyHours, queryCountedDailyHoursSummary, isValidWorkDate };
