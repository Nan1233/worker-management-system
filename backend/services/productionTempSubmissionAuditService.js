const { query, getConnection, beginTransaction, commit } = require("../models/productionTempModelShared");

function createSubmissionAuditWriter(rollbackOrThrow, { acquireConnection = getConnection } = {}) {
const createAuditAfterChildrenBatch = async ({ tempIds, audit, data, requestIds, logicalDuplicateKey, seedRecovery = null }) => {
    const ids = [...new Set((tempIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    if (!ids.length) return;
    const connection = await acquireConnection();
    try {
        await beginTransaction(connection);
        const marks = ids.map(() => "?").join(",");
        // Read all snapshot components in a fixed number of TiDB HTTP requests,
        // rather than opening a transaction and issuing 5+ statements per report.
        const reports = await query(connection, `SELECT * FROM production_reports_temp WHERE id IN (${marks}) ORDER BY id`, ids);
        if (seedRecovery) {
            if (ids.length !== 1 || reports.length !== 1) throw new Error('TEST_SEED_AUDIT_IDENTITY');
            const r=reports[0], actor=Number(audit?.userId);
            const date=r.work_date instanceof Date?r.work_date.toISOString().slice(0,10):String(r.work_date).slice(0,10);
            if (r.status!=='pending' || Number(r.worker_id)!==Number(seedRecovery.worker_id) || Number(r.process_id)!==Number(seedRecovery.process_id) || date!==seedRecovery.work_date) throw new Error('TEST_SEED_AUDIT_IDENTITY');
            const extra=typeof r.extra_data==='string'?JSON.parse(r.extra_data):r.extra_data||{};
            if (![r.client_request_id,extra.machine_group_request_id,extra.gc_group_request_id].includes(seedRecovery.client_request_id)) throw new Error('TEST_SEED_AUDIT_IDENTITY');
            const actions=await query(connection,"SELECT user_id FROM report_action_logs WHERE report_type='temp' AND report_id=? AND action='CREATE'",ids);
            const versions=await query(connection,"SELECT version_no FROM report_versions WHERE report_type='temp' AND report_id=?",ids);
            const activities=await query(connection,"SELECT user_id FROM activity_logs WHERE action='CREATE_REPORT' AND entity_type='temp_report' AND entity_id=?",[String(ids[0])]);
            if(actions.length===1 && Number(actions[0].user_id)===actor && versions.length===1 && Number(versions[0].version_no)===1 && activities.length===1 && Number(activities[0].user_id)===actor) {
                await query(connection,"UPDATE production_reports_temp SET review_note=NULL WHERE id=? AND review_note LIKE 'Audit chưa hoàn tất:%'",ids);
                await commit(connection); return;
            }
            if(actions.length||versions.length||activities.length) throw new Error('TEST_SEED_AUDIT_PARTIAL_CONFLICT');
            data=r; requestIds=[r.client_request_id]; logicalDuplicateKey=r.logical_duplicate_key;
        }
        const defects = await query(connection,
            `SELECT d.temp_report_id,d.id,d.defect_type_id,dt.defect_code,dt.defect_name,d.quantity
               FROM production_temp_defects d LEFT JOIN defect_types dt ON dt.id=d.defect_type_id
              WHERE d.temp_report_id IN (${marks}) ORDER BY d.temp_report_id,d.id`, ids);
        const deductions = await query(connection,
            `SELECT d.temp_report_id,d.id,d.deduction_type_id,dt.deduction_code,dt.deduction_name,d.hours
               FROM production_temp_deductions d LEFT JOIN deduction_types dt ON dt.id=d.deduction_type_id
              WHERE d.temp_report_id IN (${marks}) ORDER BY d.temp_report_id,d.id`, ids);
        const machineLines = await query(connection,
            `SELECT * FROM production_temp_machine_lines WHERE temp_report_id IN (${marks}) ORDER BY temp_report_id,sort_order,id`, ids);
        const machineIds = machineLines.map((line) => Number(line.id)).filter(Boolean);
        const machineDefects = machineIds.length
            ? await query(connection, `SELECT * FROM production_temp_machine_defects WHERE machine_line_id IN (${machineIds.map(() => "?").join(",")}) ORDER BY machine_line_id,id`, machineIds)
            : [];
        const byReport = new Map(reports.map((report) => [Number(report.id), {
            ...report, defects: [], deductions: [], machine_lines: []
        }]));
        for (const item of defects) byReport.get(Number(item.temp_report_id))?.defects.push(item);
        for (const item of deductions) byReport.get(Number(item.temp_report_id))?.deductions.push(item);
        const lineDefects = new Map();
        for (const item of machineDefects) {
            const key = Number(item.machine_line_id);
            if (!lineDefects.has(key)) lineDefects.set(key, []);
            lineDefects.get(key).push(item);
        }
        for (const line of machineLines) {
            const report = byReport.get(Number(line.temp_report_id));
            if (report) report.machine_lines.push({ ...line, defects: lineDefects.get(Number(line.id)) || [] });
        }

        const versionRows = await query(connection,
            `SELECT report_id, COALESCE(MAX(version_no),0) AS max_version
               FROM report_versions WHERE report_type='temp' AND report_id IN (${marks})
              GROUP BY report_id`, ids);
        const maxById = new Map(versionRows.map((row) => [Number(row.report_id), Number(row.max_version) || 0]));
        const versionValues = [];
        const actionValues = [];
        const activityValues = [];
        const actorId = Number(audit?.userId || 0) || null;
        for (let index = 0; index < ids.length; index += 1) {
            const id = ids[index];
            const snapshot = byReport.get(id);
            if (snapshot) versionValues.push(["temp", id, (maxById.get(id) || 0) + 1, JSON.stringify(snapshot), "Tạo báo cáo chờ duyệt", actorId]);
            actionValues.push(["temp", id, actorId, "CREATE", audit?.note || "Công nhân tạo báo cáo", audit?.ipAddress || null, audit?.userAgent || null]);
            activityValues.push([actorId, "CREATE_REPORT", "temp_report", String(id), "Công nhân tạo báo cáo chờ duyệt",
                JSON.stringify({ processId: data.process_id, workDate: data.work_date, shift: data.shift,
                    clientRequestId: requestIds?.[index] || null, logicalDuplicateKey }),
                audit?.ipAddress || null, audit?.userAgent || null]);
        }
        if (versionValues.length) {
            await query(connection,
                `INSERT INTO report_versions (report_type,report_id,version_no,snapshot_json,change_reason,created_by) VALUES ${versionValues.map(() => "(?,?,?,?,?,?)").join(",")}`,
                versionValues.flat());
        }
        if (actionValues.length) {
            await query(connection,
                `INSERT INTO report_action_logs (report_type,report_id,user_id,action,note,ip_address,user_agent) VALUES ${actionValues.map(() => "(?,?,?,?,?,?,?)").join(",")}`,
                actionValues.flat());
        }
        if (activityValues.length) {
            await query(connection,
                `INSERT INTO activity_logs (user_id,action,entity_type,entity_id,description,metadata_json,ip_address,user_agent) VALUES ${activityValues.map(() => "(?,?,?,?,?,?,?,?)").join(",")}`,
                activityValues.flat());
        }
        if(seedRecovery) await query(connection,"UPDATE production_reports_temp SET review_note=NULL WHERE id=? AND review_note LIKE 'Audit chưa hoàn tất:%'",ids);
        await commit(connection);
    } catch (error) {
        await rollbackOrThrow(connection, error);
        throw error;
    } finally {
        await connection.release();
    }
};

    return createAuditAfterChildrenBatch;
}

module.exports = { createSubmissionAuditWriter };
