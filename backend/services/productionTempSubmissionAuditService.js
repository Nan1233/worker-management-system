const { query, getConnection, beginTransaction, commit } = require("../models/productionTempModelShared");

// Only explicit SQL EXISTS zero values prove that a detail read is unnecessary.
const isExplicitZero = value => value === 0 || value === '0';

// Prepare only request-derived fields, never database snapshot fields or IDs.
function prepareSubmissionAudit({audit, data, requestIds, logicalDuplicateKey}) {
    const actorId = Number(audit?.userId || 0) || null;
    return {
        actorId, note: audit?.note || "Công nhân tạo báo cáo",
        ipAddress: audit?.ipAddress || null, userAgent: audit?.userAgent || null,
        metadata: requestIds.map(clientRequestId => JSON.stringify({
            processId: data.process_id, workDate: data.work_date, shift: data.shift,
            clientRequestId: clientRequestId || null, logicalDuplicateKey
        }))
    };
}
function createSubmissionAuditWriter(rollbackOrThrow) {
const createAuditAfterChildrenBatch = async ({ tempIds, audit, data, requestIds, logicalDuplicateKey, connection: callerConnection, preparedAudit }) => {
    const ids = [...new Set((tempIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    if (!ids.length) return;
    const prepared = preparedAudit || prepareSubmissionAudit({audit, data, requestIds: ids.map((_,i)=>requestIds?.[i]), logicalDuplicateKey});
    const ownsConnection = !callerConnection;
    const connection = callerConnection || await getConnection();
    try {
        if (ownsConnection) await beginTransaction(connection);
        const marks = ids.map(() => "?").join(",");
        // Read all snapshot components in a fixed number of TiDB HTTP requests,
        // rather than opening a transaction and issuing 5+ statements per report.
        const reports = await query(connection, `SELECT t.*, (SELECT COALESCE(MAX(v.version_no),0) FROM report_versions v WHERE v.report_type='temp' AND v.report_id=t.id) AS _ktc_audit_max_version, EXISTS (SELECT 1 FROM production_temp_defects d WHERE d.temp_report_id=t.id) AS _ktc_has_defects, EXISTS (SELECT 1 FROM production_temp_deductions d WHERE d.temp_report_id=t.id) AS _ktc_has_deductions, EXISTS (SELECT 1 FROM production_temp_machine_lines l WHERE l.temp_report_id=t.id) AS _ktc_has_machine_lines FROM production_reports_temp t WHERE t.id IN (${marks}) ORDER BY t.id`, ids);
        if (callerConnection && (reports.length !== ids.length || ids.some(id => !reports.some(row => Number(row.id) === id)) || reports.some(row => Number(row._ktc_audit_max_version) !== 0))) {
            throw new Error('CREATE audit requires every new report and no prior version');
        }
        const defects = callerConnection && reports.every(row => isExplicitZero(row._ktc_has_defects)) ? [] : await query(connection,
            `SELECT d.temp_report_id,d.id,d.defect_type_id,dt.defect_code,dt.defect_name,d.quantity
               FROM production_temp_defects d LEFT JOIN defect_types dt ON dt.id=d.defect_type_id
              WHERE d.temp_report_id IN (${marks}) ORDER BY d.temp_report_id,d.id`, ids);
        const deductions = callerConnection && reports.every(row => isExplicitZero(row._ktc_has_deductions)) ? [] : await query(connection,
            `SELECT d.temp_report_id,d.id,d.deduction_type_id,dt.deduction_code,dt.deduction_name,d.hours
               FROM production_temp_deductions d LEFT JOIN deduction_types dt ON dt.id=d.deduction_type_id
              WHERE d.temp_report_id IN (${marks}) ORDER BY d.temp_report_id,d.id`, ids);
        const machineLines = callerConnection && reports.every(row => isExplicitZero(row._ktc_has_machine_lines)) ? [] : await query(connection,
            `SELECT l.*, EXISTS (SELECT 1 FROM production_temp_machine_defects md WHERE md.machine_line_id=l.id) AS _ktc_has_machine_defects FROM production_temp_machine_lines l WHERE l.temp_report_id IN (${marks}) ORDER BY l.temp_report_id,l.sort_order,l.id`, ids);
        const machineIds = machineLines.map((line) => Number(line.id)).filter(Boolean);
        // A new report's persisted machine rows are authoritative. Skip only
        // when every row explicitly proves that no detail exists; missing or
        // unexpected flags use the original read. Standalone callers retain it.
        const noMachineDefects = callerConnection && machineLines.every(line =>
            isExplicitZero(line._ktc_has_machine_defects));
        const machineDefects = machineIds.length && !noMachineDefects
            ? await query(connection, `SELECT * FROM production_temp_machine_defects WHERE machine_line_id IN (${machineIds.map(() => "?").join(",")}) ORDER BY machine_line_id,id`, machineIds)
            : [];
        // The version high-water mark is read in the same transaction snapshot
        // as the parent. Never include the synthetic alias in a restore snapshot.
        const maxById = new Map();
        const byReport = new Map(reports.map(({ _ktc_audit_max_version, _ktc_has_defects, _ktc_has_deductions, _ktc_has_machine_lines, ...report }) => {
            maxById.set(Number(report.id), Number(_ktc_audit_max_version) || 0);
            return [Number(report.id), { ...report, defects: [], deductions: [], machine_lines: [] }];
        }));
        for (const item of defects) byReport.get(Number(item.temp_report_id))?.defects.push(item);
        for (const item of deductions) byReport.get(Number(item.temp_report_id))?.deductions.push(item);
        const lineDefects = new Map();
        for (const item of machineDefects) {
            const key = Number(item.machine_line_id);
            if (!lineDefects.has(key)) lineDefects.set(key, []);
            lineDefects.get(key).push(item);
        }
        for (const { _ktc_has_machine_defects, ...line } of machineLines) {
            const report = byReport.get(Number(line.temp_report_id));
            if (report) report.machine_lines.push({ ...line, defects: lineDefects.get(Number(line.id)) || [] });
        }

        const versionValues = [];
        const actionValues = [];
        const activityValues = [];
        const {actorId, note, ipAddress, userAgent, metadata} = prepared;
        for (let index = 0; index < ids.length; index += 1) {
            const id = ids[index];
            const snapshot = byReport.get(id);
            if (snapshot) versionValues.push(["temp", id, (maxById.get(id) || 0) + 1, JSON.stringify(snapshot), "Tạo báo cáo chờ duyệt", actorId]);
            actionValues.push(["temp", id, actorId, "CREATE", note, ipAddress, userAgent]);
            activityValues.push([actorId, "CREATE_REPORT", "temp_report", String(id), "Công nhân tạo báo cáo chờ duyệt",
                metadata[index], ipAddress, userAgent]);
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
        if (ownsConnection) await commit(connection);
    } catch (error) {
        if (ownsConnection) await rollbackOrThrow(connection, error);
        throw error;
    } finally {
        if (ownsConnection) connection.release();
    }
};

    return createAuditAfterChildrenBatch;
}

module.exports = { createSubmissionAuditWriter, prepareSubmissionAudit };
