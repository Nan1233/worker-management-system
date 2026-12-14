const { enforceDailyHoursLocked } = require("./productionTempDailyHoursPolicy");
const crypto = require("node:crypto");
const xlbv = require("../services/xlbvPersistence");
const db = require("../config/db");


const { query } = require("./productionTempModelShared");
const { buildLogicalDuplicateKey } = require("../utils/logicalDuplicateReportIdentity");
const { CAN_PARTICIPATION_WRITERS_READY, EP_PARTICIPATION_WRITERS_READY, participationReady }=require("../domain/canParticipationActivation");

const { storedStandardSource } = require('../utils/standardSourceCode');
const getStoredWorkType = (value) => {
    if (value && typeof value === "object") return String(value.work_type || "").trim();
    if (typeof value === "string") {
        try { return String(JSON.parse(value)?.work_type || "").trim(); } catch {}
    }
    return "";
};

module.exports = {
    // Persist grouped machine reports with one multi-row INSERT and resolve all
    // generated IDs with one indexed lookup by the existing idempotency keys.
    // This avoids one INSERT + LAST_INSERT_ID() pair for every MAI product line.
    async createMany(reports, executor = db) {
        const items = Array.isArray(reports) ? reports : [];
        if (!items.length) return [];
        if (items.length === 1) return [await this.create(items[0], executor)];

        const requestIds = items.map((item) => String(item.client_request_id || "").trim());
        if (requestIds.some((id) => !id) || new Set(requestIds).size !== requestIds.length) {
            throw Object.assign(new Error("Mã gửi báo cáo nhóm bị thiếu hoặc trùng"), { status: 422, code: "INVALID_GROUP_REQUEST_IDS", isPublic: true });
        }
        if (items.some(item => Number(item.worker_id) !== Number(items[0].worker_id))) {
            throw Object.assign(new Error("Báo cáo nhóm không cùng công nhân"), { status: 422, code: "INVALID_GROUP_WORKER", isPublic: true });
        }
        for (const item of items) { const extra=xlbv.prepareNew(item); if(extra) item.extra_data=extra; }
        // Daily-hours and worker locking are enforced exactly once for the group.
        await enforceDailyHoursLocked(executor, items[0]);
        const columns = [
            "worker_id", "process_id", "work_date", "entry_date", "shift",
            "operation_type", "operation_mode", "machine_no", "product_name",
            "total_time", "actual_time", "deduction_time", "standard_output",
            "standard_version_id", "machine_standard_id", "training_percent_snapshot",
            "actual_output", "tt_ok", "tt_ng", "note", "extra_data",
            "client_request_id", "logical_duplicate_key"
        ];
        const rowValues = (data) => [
            data.worker_id, data.process_id, data.work_date,
            data.entry_date || new Date().toISOString().slice(0, 10),
            data.shift, data.operation_type ?? data.operationType ?? null,
            data.operation_mode ?? data.operationMode ?? null,
            data.machine_no || null, data.product_name || null,
            Number(data.total_time) || 0, Number(data.actual_time) || 0,
            Number(data.deduction_time) || 0, Number(data.standard_output) || 0,
            Number(data.standard_version_id) || null, Number(data.machine_standard_id) || null,
            data.training_percent_snapshot === null || data.training_percent_snapshot === undefined ? null : Number(data.training_percent_snapshot),
            Number(data.actual_output) || 0, Number(data.tt_ok) || 0, Number(data.tt_ng) || 0,
            data.note || "", JSON.stringify(data.extra_data || {}),
            data.client_request_id || null, data.logical_duplicate_key || null
        ];
        const placeholders = items.map(() => `(${columns.map(() => "?").join(", ")}, 'pending')`).join(", ");
        await query(executor,
            `INSERT INTO production_reports_temp (${columns.join(", ")}, status) /* KTC_BATCH_ID_LOOKUP */ VALUES ${placeholders}`,
            items.flatMap(rowValues)
        );
        const rows = await query(executor,
            `SELECT id, client_request_id FROM production_reports_temp
              WHERE worker_id=? AND client_request_id IN (${requestIds.map(() => "?").join(", ")})`,
            [Number(items[0].worker_id), ...requestIds]
        );
        const idByRequest = new Map(rows.map((row) => [String(row.client_request_id), Number(row.id)]));
        const ids = requestIds.map((id) => idByRequest.get(id));
        if (ids.some((id) => !Number.isInteger(id) || id <= 0)) {
            throw new Error("Could not resolve every grouped production report ID after batch insert");
        }
        return ids;
    },

    async create(data, executor = db) {
        const extra=xlbv.prepareNew(data); if(extra) data.extra_data=extra;
        await enforceDailyHoursLocked(executor, data);

        const sql = `
            INSERT INTO production_reports_temp
            (
                worker_id, process_id, work_date, entry_date, shift,
                operation_type, operation_mode, machine_no,
                product_name, total_time, actual_time, deduction_time,
                standard_output, standard_version_id, machine_standard_id, training_percent_snapshot, actual_output, tt_ok, tt_ng, note, extra_data,
                client_request_id, logical_duplicate_key, status
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
        `;

        const result = await query(executor, sql, [
            data.worker_id,
            data.process_id,
            data.work_date,
            data.entry_date || new Date().toISOString().slice(0, 10),
            data.shift,
            data.operation_type ?? data.operationType ?? null,
            data.operation_mode ?? data.operationMode ?? null,
            data.machine_no || null,
            data.product_name || null,
            Number(data.total_time) || 0,
            Number(data.actual_time) || 0,
            Number(data.deduction_time) || 0,
            Number(data.standard_output) || 0,
            Number(data.standard_version_id) || null,
            Number(data.machine_standard_id) || null,
            data.training_percent_snapshot === null || data.training_percent_snapshot === undefined ? null : Number(data.training_percent_snapshot),
            Number(data.actual_output) || 0,
            Number(data.tt_ok) || 0,
            Number(data.tt_ng) || 0,
            data.note || "",
            JSON.stringify(data.extra_data || {}),
            data.client_request_id || null,
            data.logical_duplicate_key || null
        ]);

        return result.insertId;
    },


    async findByClientRequest(workerId, clientRequestId, executor = db) {
        if (!workerId || !clientRequestId) return null;
        const rows = await query(
            executor,
            `SELECT id, status, JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$._ktc_request_fingerprint_v1')) AS request_fingerprint FROM production_reports_temp
             WHERE worker_id = ? AND client_request_id = ? LIMIT 1`,
            [workerId, clientRequestId]
        );
        return rows[0] || null;
    },

    async findSimilarTempReport({ workerId, processId, workDate, shift, machineNo, productName, logicalDuplicateKey = null, includeApprovedCandidate = false }, executor = db) {
        const params = [workerId, processId, workDate, shift];
        let identitySql;
        if (logicalDuplicateKey && participationReady(processId)) {
            // Legacy identity has no interval. Occupancy admission handles it
            // conservatively; do not equate distinct CAN runs by machine alone.
            identitySql = 't.logical_duplicate_key = ?';
            params.push(logicalDuplicateKey);
        } else if (logicalDuplicateKey) {
            identitySql = `((t.logical_duplicate_key = ?) OR (t.logical_duplicate_key IS NULL AND t.machine_no <=> ? AND t.product_name <=> ?))`;
            params.push(logicalDuplicateKey, machineNo, productName);
        } else {
            identitySql = `(t.machine_no <=> ? AND t.product_name <=> ?)`;
            params.push(machineNo, productName);
        }
        const tempSql = `SELECT t.id, t.status, t.work_date, t.shift, t.machine_no, t.product_name, t.logical_duplicate_key, t.created_at, t.updated_at,
                    CASE WHEN t.status='approved' THEN 'approved' ELSE 'temp' END AS report_type
             FROM production_reports_temp t
             WHERE t.worker_id = ?
               AND t.process_id = ?
               AND t.work_date = ?
               AND t.shift = ?
               AND ${identitySql}
               AND (
                    t.status IN ('pending', 'need_fix')
                    OR (t.status='approved' AND EXISTS (
                        SELECT 1 FROM production_reports a
                        WHERE a.source_temp_id=t.id AND a.status <> 'deleted'
                    ))
               )
             ORDER BY t.created_at DESC, t.id DESC
             LIMIT 1`;
        if (!includeApprovedCandidate) {
            const rows = await query(executor, tempSql, params);
            return rows[0] || null;
        }
        // One consistent read for the common no-duplicate case. Preserve temp
        // priority, including live approved descendants and legacy NULL keys.
        // The sentinel is NOT a duplicate: it only requests the existing
        // approved identity reconstruction (including machine participation).
        const rows = await query(executor,
            `SELECT candidate.*, 0 AS _ktc_approved_candidate FROM (${tempSql}) candidate
             UNION ALL
             SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,1
             WHERE EXISTS (SELECT 1 FROM production_reports a
               WHERE a.worker_id=? AND a.process_id=? AND a.work_date=? AND a.shift=? AND a.status <> 'deleted')`,
            [...params, workerId, processId, workDate, shift]);
        const temp = rows.find(row => Number(row._ktc_approved_candidate) === 0);
        if (temp) {
            const { _ktc_approved_candidate, ...report } = temp;
            return { report, approvedCandidate: false };
        }
        return { report: null, approvedCandidate: rows.some(row => Number(row._ktc_approved_candidate) === 1) };
    },

    async findSimilarApprovedReport({ workerId, processId, workDate, shift, logicalDuplicateKey }, executor = db) {
        if (!logicalDuplicateKey) return null;
        const rows = await query(executor,
            `SELECT id, worker_id, process_id, work_date, shift, operation_mode, machine_no, product_name, extra_data, status, created_at, updated_at
             FROM production_reports
             WHERE worker_id=? AND process_id=? AND work_date=? AND shift=? AND status <> 'deleted'
             ORDER BY id DESC
             FOR UPDATE`,
            [workerId, processId, workDate, shift]
        );
        if (!rows.length) return null;
        const ids = rows.map((row) => Number(row.id)).filter(Boolean);
        const placeholders = ids.map(() => '?').join(',');
        const machineRows = ids.length ? await query(executor,
            `SELECT report_id,machine_code,product_code,sort_order,id,CAST(participation_start_at AS CHAR) participation_start_at,CAST(participation_end_at AS CHAR) participation_end_at
             FROM production_report_machine_lines
             WHERE report_id IN (${placeholders})
             ORDER BY report_id,sort_order,id
             FOR UPDATE`, ids) : [];
        const byReport = new Map();
        for (const line of machineRows) {
            const reportId = Number(line.report_id);
            if (!byReport.has(reportId)) byReport.set(reportId, []);
            byReport.get(reportId).push(line);
        }
        for (const row of rows) {
            const key = buildLogicalDuplicateKey({
                workerId: row.worker_id,
                processId: row.process_id,
                workDate: row.work_date,
                shift: row.shift,
                operationMode: row.operation_mode,
                machineNo: row.machine_no,
                productName: row.product_name,
                workType: getStoredWorkType(row.extra_data),
                machineLines: byReport.get(Number(row.id)) || [],
            });
            if (key === logicalDuplicateKey) return { ...row, report_type: 'approved' };
        }
        return null;
    },

    async findSimilarApprovedReportWithoutRowLock({ workerId, processId, workDate, shift, logicalDuplicateKey }, executor = db) {
        if (!logicalDuplicateKey) return null;
        const rows = await query(executor,
            `SELECT id, worker_id, process_id, work_date, shift, operation_mode, machine_no, product_name, extra_data, status, created_at, updated_at
             FROM production_reports WHERE worker_id=? AND process_id=? AND work_date=? AND shift=? AND status <> 'deleted' ORDER BY id DESC`,
            [workerId, processId, workDate, shift]);
        if (!rows.length) return null;
        const ids = rows.map((r) => Number(r.id)).filter(Boolean);
        const machineRows = await query(executor,
            `SELECT report_id,machine_code,product_code,sort_order,id,CAST(participation_start_at AS CHAR) participation_start_at,CAST(participation_end_at AS CHAR) participation_end_at FROM production_report_machine_lines
             WHERE report_id IN (${ids.map(() => '?').join(',')}) ORDER BY report_id,sort_order,id`, ids);
        const byReport = new Map();
        for (const line of machineRows) {
            const id = Number(line.report_id);
            if (!byReport.has(id)) byReport.set(id, []);
            byReport.get(id).push(line);
        }
        for (const row of rows) {
            const key = buildLogicalDuplicateKey({
                workerId: row.worker_id, processId: row.process_id, workDate: row.work_date,
                shift: row.shift, operationMode: row.operation_mode, machineNo: row.machine_no,
                productName: row.product_name, workType: (() => { try { const extra = typeof row.extra_data === "string" ? JSON.parse(row.extra_data) : row.extra_data; return String(extra?.work_type || "").trim(); } catch { return ""; } })(), machineLines: byReport.get(Number(row.id)) || []
            });
            if (key === logicalDuplicateKey) return { ...row, report_type: "approved" };
        }
        return null;
    },

    async findSimilarReport(input, executor = db) {
        const temp = await this.findSimilarTempReport(input, executor);
        if (temp) return temp;
        return this.findSimilarApprovedReport(input, executor);
    },


    async lockClientRequestId(workerId, clientRequestId, executor = db) {
        const worker = Number(workerId);
        const requestId = String(clientRequestId || "").trim();
        if (!Number.isInteger(worker) || worker <= 0 || !requestId) return;

        const logicalLockKey = crypto
            .createHash("sha256")
            .update(`client-request:${worker}:${requestId}`, "utf8")
            .digest("hex");

        await query(
            executor,
            `INSERT INTO production_report_duplicate_locks (logical_key, last_used_at)
             VALUES (?, NOW())
             ON DUPLICATE KEY UPDATE last_used_at = last_used_at`,
            [logicalLockKey]
        );
        await query(
            executor,
            `SELECT logical_key
             FROM production_report_duplicate_locks
             WHERE logical_key = ?
             FOR UPDATE`,
            [logicalLockKey]
        );
    },

    async lockLogicalDuplicateKey(logicalDuplicateKey, executor = db) {
        if (!logicalDuplicateKey) return;
        await query(
            executor,
            `INSERT INTO production_report_duplicate_locks (logical_key, last_used_at)
             VALUES (?, NOW())
             ON DUPLICATE KEY UPDATE last_used_at = last_used_at`,
            [logicalDuplicateKey]
        );
        await query(
            executor,
            `SELECT logical_key FROM production_report_duplicate_locks WHERE logical_key = ? FOR UPDATE`,
            [logicalDuplicateKey]
        );
    },

    // Staged CAN lock helper. All writers must adopt it atomically before activation.
    async lockCanParticipationKeys(scope, executor = db) {
        const {canCapacityScopes,canIdentityKeys}=require('../domain/canCapacityTransaction');
        const scopes=Array.isArray(scope)?scope:[scope];
        const rawKeys=scopes.flatMap(item=>item.identityOnly?canIdentityKeys(item):canCapacityScopes(item));
        const keys=[...new Set(rawKeys)].map(key=>crypto.createHash("sha256").update(key,"utf8").digest("hex")).sort();
        await query(executor,`INSERT INTO production_report_duplicate_locks (logical_key,last_used_at) VALUES ${keys.map(()=>"(?, NOW())").join(",")} ON DUPLICATE KEY UPDATE last_used_at=last_used_at`,keys);
        await query(executor,`SELECT logical_key FROM production_report_duplicate_locks WHERE logical_key IN (${keys.map(()=>"?").join(",")}) ORDER BY logical_key FOR UPDATE`,keys);
    },

    async lockMachineCapacityKeys(processId, workDate, shift, machineLines, executor = db) {
        const machines = [...new Set((Array.isArray(machineLines) ? machineLines : [])
            .map((line) => String(line?.machine_code || "").trim().toUpperCase())
            .filter(Boolean))].sort();
        const date = String(workDate || "").slice(0, 10);
        const shiftKey = String(shift || "").trim().toUpperCase();
        const process = Number(processId);
        if (!Number.isInteger(process) || process <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !shiftKey || !machines.length) return;

        // GC master configuration and report writes must serialize on the
        // same machine rows, before the date/shift-specific capacity locks.
        // Read with a locking current read, not the transaction's old snapshot.
        const ids = [...new Set((Array.isArray(machineLines) ? machineLines : []).map(line => Number(line.machine_id)).filter(id => Number.isSafeInteger(id) && id > 0))].sort((a,b)=>a-b);
        if (process === 1) {
            const idClause = ids.length ? `id IN (${ids.map(()=>"?").join(",")}) OR ` : "";
            await query(executor,
                `SELECT id FROM machines WHERE process_id=? AND (${idClause}UPPER(TRIM(machine_code)) IN (${machines.map(()=>"?").join(",")})) ORDER BY id FOR UPDATE`,
                [process,...ids,...machines]);
        }

        // Batch the deterministic machine keys into one INSERT + one ordered locking SELECT.
        // Sorting the hashed keys gives every concurrent submission the same lock acquisition order,
        // while keeping the Cloudflare Worker statement budget independent of machine count.
        const keys = machines.map((machineCode) => crypto.createHash("sha256")
            .update(`machine-capacity:${process}:${date}:${shiftKey}:${machineCode}`, "utf8")
            .digest("hex")).sort();
        const placeholders = keys.map(() => "(?, NOW())").join(", ");
        await query(
            executor,
            `INSERT INTO production_report_duplicate_locks (logical_key, last_used_at)
             VALUES ${placeholders}
             ON DUPLICATE KEY UPDATE last_used_at = last_used_at`,
            keys
        );
        await query(
            executor,
            `SELECT logical_key FROM production_report_duplicate_locks
             WHERE logical_key IN (${keys.map(() => "?").join(",")})
             ORDER BY logical_key
             FOR UPDATE`,
            keys
        );
    },


    async findRecentIdentical(data, executor = db) {
        const rows = await query(
            executor,
            `SELECT id, status
             FROM production_reports_temp
             WHERE worker_id = ?
               AND process_id = ?
               AND work_date = ?
               AND shift = ?
               AND machine_no <=> ?
               AND product_name <=> ?
               AND total_time = ?
               AND actual_time = ?
               AND deduction_time = ?
               AND actual_output = ?
               AND tt_ok = ?
               AND tt_ng = ?
               AND created_at >= DATE_SUB(NOW(), INTERVAL 5 SECOND)
             ORDER BY id DESC
             LIMIT 1`,
            [
                data.worker_id, data.process_id, data.work_date, data.shift,
                data.machine_no || null, data.product_name || null,
                Number(data.total_time) || 0, Number(data.actual_time) || 0,
                Number(data.deduction_time) || 0, Number(data.actual_output) || 0,
                Number(data.tt_ok) || 0, Number(data.tt_ng) || 0
            ]
        );
        return rows[0] || null;
    },

    ...require('./productionTempDetailWriteModel'),

    async logAction({ reportType = "temp", reportId, userId, action, note = null, ipAddress = null, userAgent = null }, executor = db) {
        if (!reportId || !userId || !action) return;

        await query(
            executor,
            `INSERT INTO report_action_logs
             (report_type, report_id, user_id, action, note, ip_address, user_agent)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [reportType, reportId, userId, action, note, ipAddress, userAgent]
        );
    },


    async replaceMachineLines(tempReportId, machineLines = [], executor = db, options = {}) {
        // Subrequest budget (Cloudflare Worker: 50 per invocation, every TiDB HTTP statement counts):
        // the number of statements here is CONSTANT in the number of machines.
        //  - old lines are taken from `options.oldLines` when the caller already read them in the same
        //    transaction (otherwise one SELECT);
        //  - all lines are written with ONE multi-row INSERT;
        //  - all machine defects are written with ONE INSERT ... SELECT that maps each defect to its
        //    line through (temp_report_id, sort_order). No per-line LAST_INSERT_ID() is needed, so the
        //    id mapping can never be guessed or shifted.
        // A report that was inserted in this same transaction cannot own old lines: skip lookup + DELETEs.
        let oldLines = [];
        if (options.isNewReport !== true) {
            oldLines = Array.isArray(options.oldLines)
                ? options.oldLines
                : await query(executor, `SELECT id, machine_event_id, machine_code, product_code FROM production_temp_machine_lines WHERE temp_report_id = ?`, [tempReportId]);
            if (oldLines.length) {
                // One multi-table DELETE removes the old defects and the old lines together (was: DELETE defects IN (ids)
                // + DELETE lines). oldLines is read in the same transaction, under the report row lock.
                await query(executor, `DELETE d, l FROM production_temp_machine_lines l LEFT JOIN production_temp_machine_defects d ON d.machine_line_id = l.id WHERE l.temp_report_id = ?`, [tempReportId]);
            }
        }
        if (!Array.isArray(machineLines) || machineLines.length === 0) return;

        const lineRows = [];
        const defectRows = [];
        for (let index = 0; index < Math.min(machineLines.length, 4); index += 1) {
            const line = machineLines[index] || {};
            const requestedEventId = line.machine_event_id || null;
            const normalizedRequestedEventId = Number(requestedEventId) || null;
            const preservedEventId = normalizedRequestedEventId || (
                options.preserveEventLinks
                    ? Number((oldLines || []).find((old) =>
                        String(old.machine_code || '').trim().toUpperCase() === String(line.machine_code || '').trim().toUpperCase()
                        && String(old.product_code || '').trim() === String(line.product_code || '').trim()
                      )?.machine_event_id || 0) || null
                    : null
            );
            lineRows.push([
                tempReportId,
                preservedEventId,
                Number(line.machine_id) || null,
                String(line.machine_code || "").trim(),
                line.participation_start_at || null,
                line.participation_end_at || null,
                Number(line.product_standard_id) || null,
                Number(line.standard_version_id) || null,
                Number(line.machine_standard_id) || null,
                String(line.product_code || "").trim(),
                Number(line.machine_time_hours) || 0,
                Number(line.standard_output) || 0,
                Number(line.standard_time_seconds) || null,
                storedStandardSource(line.standard_source),
                Math.max(0, (Number(options.processId) === 8 ? Number(line.ok_quantity) || 0 : Math.trunc(Number(line.ok_quantity) || 0))),
                Math.max(0, (Number(options.processId) === 8 ? Number(line.ng_quantity) || 0 : Math.trunc(Number(line.ng_quantity) || 0))),
                Number(line.maximum_output) || 0,
                Number(line.deduction_time_hours) || 0,
                JSON.stringify(Array.isArray(line.deductions) ? line.deductions : []),
                Number(line.counted_output) || 0,
                Number(line.earned_standard_hours) || 0,
                JSON.stringify(Array.isArray(line.defects) ? line.defects : []),
                index + 1
            ]);
            for (const item of (Array.isArray(line.defects) ? line.defects : [])) {
                const quantity = Number(options.processId) === 8 ? Number(item?.quantity) || 0 : Math.trunc(Number(item?.quantity) || 0);
                if (quantity <= 0) continue;
                defectRows.push([
                    index + 1,
                    Number(item?.defect_type_id) || null,
                    String(item?.defect_code || "").trim() || null,
                    String(item?.defect_name || "").trim() || null,
                    quantity
                ]);
            }
        }

        await query(executor, `INSERT INTO production_temp_machine_lines
            (temp_report_id, machine_event_id, machine_id, machine_code, participation_start_at, participation_end_at, product_standard_id, standard_version_id, machine_standard_id, product_code,
             machine_time_hours, standard_output, standard_time_seconds, standard_source,
             ok_quantity, ng_quantity, maximum_output, deduction_time_hours, deductions_json, counted_output, earned_standard_hours,
             defects_json, sort_order)
            VALUES ${lineRows.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}`, lineRows.flat());

        if (!defectRows.length) return;
        await query(executor,
            `INSERT INTO production_temp_machine_defects
             (machine_line_id, defect_type_id, defect_code, defect_name, quantity)
             SELECT ml.id, v.defect_type_id, v.defect_code, v.defect_name, v.quantity
               FROM production_temp_machine_lines ml
               JOIN (${defectRows.map(() => "SELECT ? AS sort_order, ? AS defect_type_id, ? AS defect_code, ? AS defect_name, ? AS quantity").join(" UNION ALL ")}) v
                 ON v.sort_order = ml.sort_order
              WHERE ml.temp_report_id = ?`,
            [...defectRows.flat(), tempReportId]
        );
    },

    // Batch machine-line persistence across all child reports in one MAI/GC submission.
    // temp_report_id is carried per row so multiple reports can share one INSERT safely.
    async replaceMachineLinesBatch(reportGroups = [], executor = db) {
        const lineRows = [];
        const defectRows = [];
        for (const group of (Array.isArray(reportGroups) ? reportGroups : [])) {
            const reportId = Number(group?.tempReportId);
            const machineLines = Array.isArray(group?.machineLines) ? group.machineLines : [];
            if (!Number.isInteger(reportId) || reportId <= 0) continue;
            for (let index = 0; index < Math.min(machineLines.length, 4); index += 1) {
                const line = machineLines[index] || {};
                lineRows.push([
                    reportId, Number(line.machine_event_id) || null, Number(line.machine_id) || null,
                    String(line.machine_code || "").trim(), line.participation_start_at || null, line.participation_end_at || null,
                    Number(line.product_standard_id) || null,
                    Number(line.standard_version_id) || null, Number(line.machine_standard_id) || null,
                    String(line.product_code || "").trim(), Number(line.machine_time_hours) || 0,
                    Number(line.standard_output) || 0, Number(line.standard_time_seconds) || null,
                    storedStandardSource(line.standard_source),
                    Math.max(0, (Number(group.processId) === 8 ? Math.round((Number(line.ok_quantity) || 0) * 100) / 100 : Math.trunc(Number(line.ok_quantity) || 0))),
                    Math.max(0, (Number(group.processId) === 8 ? Math.round((Number(line.ng_quantity) || 0) * 100) / 100 : Math.trunc(Number(line.ng_quantity) || 0))),
                    Number(line.maximum_output) || 0, Number(line.deduction_time_hours) || 0,
                    JSON.stringify(Array.isArray(line.deductions) ? line.deductions : []),
                    Number(line.counted_output) || 0, Number(line.earned_standard_hours) || 0,
                    JSON.stringify(Array.isArray(line.defects) ? line.defects : []), index + 1
                ]);
                for (const item of (Array.isArray(line.defects) ? line.defects : [])) {
                    const quantity = Number(group.processId) === 8 ? Math.round((Number(item?.quantity) || 0) * 100) / 100 : Math.trunc(Number(item?.quantity) || 0);
                    if (quantity <= 0) continue;
                    defectRows.push([
                        reportId, index + 1, Number(item?.defect_type_id) || null,
                        String(item?.defect_code || "").trim() || null,
                        String(item?.defect_name || "").trim() || null, quantity
                    ]);
                }
            }
        }
        if (!lineRows.length) return;
        await query(executor, `INSERT INTO production_temp_machine_lines
            (temp_report_id, machine_event_id, machine_id, machine_code, participation_start_at, participation_end_at, product_standard_id, standard_version_id, machine_standard_id, product_code,
             machine_time_hours, standard_output, standard_time_seconds, standard_source,
             ok_quantity, ng_quantity, maximum_output, deduction_time_hours, deductions_json, counted_output, earned_standard_hours,
             defects_json, sort_order)
            VALUES ${lineRows.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}`, lineRows.flat());
        if (!defectRows.length) return;
        await query(executor,
            `INSERT INTO production_temp_machine_defects
             (machine_line_id, defect_type_id, defect_code, defect_name, quantity)
             SELECT ml.id, v.defect_type_id, v.defect_code, v.defect_name, v.quantity
               FROM production_temp_machine_lines ml
               JOIN (${defectRows.map(() => "SELECT ? AS temp_report_id, ? AS sort_order, ? AS defect_type_id, ? AS defect_code, ? AS defect_name, ? AS quantity").join(" UNION ALL ")}) v
                 ON v.temp_report_id = ml.temp_report_id AND v.sort_order = ml.sort_order
        `, defectRows.flat());
    },

    _enforceDailyHoursLocked: enforceDailyHoursLocked
};
