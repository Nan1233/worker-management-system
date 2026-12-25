const { invalidateDashboardCache } = require("./dashboardSummaryCache");
const {KEY:FINGERPRINT_KEY,fingerprint,assertFingerprint}=require("./submissionRequestFingerprint");
const {parseExtraData}=require("../../shared/productionMetricPrimitives.cjs");
const { prepareGcWorkerGroup, gcGroupMetadata, createWorkerGroup } = require('./gcSubmissionAccounting');
const { validateGcGroupHours } = require('./gcGroupHoursValidator');
const { enforceDailyWorkerHours } = require("../models/productionTempDailyHoursPolicy");
const { resolveMasterDetails } = require("./productionTempMasterDetailsService");
const { validateChildTotals } = require("../domain/productionTempChildTotals");
// Coordinates production-report submission. Data access remains in the focused model modules.
const db = require("../config/db");
const createModel = require("../models/productionTempCreateModel");
const nonProductWorkService = require("./nonProductWorkCreateService");
const { createSubmissionAuditWriter } = require("./productionTempSubmissionAuditService");
const { query, getConnection, beginReadCommittedTransaction, commit, rollback } = require("../models/productionTempModelShared");
const { resolveInitialTrainingSnapshot } = require("./trainingSnapshotService");
const { validateMachineWorkerCapacityLocked } = require("./factoryMachineRuleService");
const { buildLogicalDuplicateKey } = require("./logicalDuplicateReportService");
const {
    isMaiProcess,
    shouldSplitMachineReports,
    groupMaiMachineProductLines,
    childRequestId,
    splitMachineLinePayload,
} = require("./productionMachineReportGrouping");

const { verifyDuplicateConfirmation } = require("./duplicateConfirmationService");

const { submissionQueueKey, runSerializedSubmission } = require('./productionSubmissionQueue');
const { selectReportDefects } = require("./productionTempDefectSource");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const rollbackOrThrow = async (connection, originalError) => {
    const result = await rollback(connection);
    if (result?.ok === false) {
        const diagnostic = (value) => ({
            name: value?.name || null,
            message: String(value?.message || value || "Unknown error").slice(0, 500),
            code: value?.code || null,
            errno: value?.errno ?? null,
            sqlState: value?.sqlState || null,
            status: value?.status ?? value?.statusCode ?? null,
        });
        // Preserve both failures in logs. The rollback error is secondary and must
        // not erase the SQL/transaction error that caused the rollback in the first place.
        console.error("[KTC][REPORT] transaction rollback failed", JSON.stringify({
            originalError: originalError ? diagnostic(originalError) : null,
            rollbackError: diagnostic(result.error),
        }));
        // Rollback is secondary: retain the actual SQL/transaction failure so
        // callers can distinguish a TiDB query error from a rollback transport error.
        // The rollback failure remains attached for diagnostics and is never hidden.
        if (originalError && typeof originalError === "object") {
            originalError.rollbackFailed = true;
            originalError.rollbackError = result.error;
        }
        return result;
    }
    return result;
};




const findExistingClientRequest = async (data, executor = db) => {
    const workerId = Number(data?.worker_id);
    const requestId = String(data?.client_request_id || "").trim();
    if (!Number.isInteger(workerId) || workerId <= 0 || !requestId) return null;
    // Resolve ordinary requests and grouped per-machine submissions (GC legacy + Mài).
    // Exact child request IDs take precedence; a group retry returns every child report.
    const matches = await query(executor,
        `SELECT id, status, client_request_id,
                JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$._ktc_request_fingerprint_v1')) AS request_fingerprint,
                JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.gc_group_request_id')) AS gc_group_request_id,
                JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.machine_group_request_id')) AS machine_group_request_id
           FROM production_reports_temp
          WHERE worker_id=?
            AND (client_request_id=?
                 OR JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.gc_group_request_id'))=?
                 OR JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.machine_group_request_id'))=?)
          ORDER BY id ASC`,
        [workerId, requestId, requestId, requestId]);
    const exact = matches.find((row) => String(row.client_request_id || "") === requestId);
    if (exact) { assertFingerprint([exact],data.extra_data?.[FINGERPRINT_KEY]); const {request_fingerprint,...publicRow}=exact; return publicRow; }
    if (!matches.length) return null;
    const grouped = matches.filter((row) =>
        String(row.gc_group_request_id || "") === requestId
        || String(row.machine_group_request_id || "") === requestId
    );
    if (!grouped.length) return null;
    assertFingerprint(grouped,data.extra_data?.[FINGERPRINT_KEY]);
    const {request_fingerprint,...publicRow}=grouped[0];
    return { ...publicRow, machine_group_ids: grouped.map((row) => Number(row.id)) };
};

const idempotent = (row) => ({
    id: Number(row.id),
    ids: Array.isArray(row.machine_group_ids) ? row.machine_group_ids
        : (Array.isArray(row.gc_group_ids) ? row.gc_group_ids : [Number(row.id)]),
    duplicate: true, duplicate_reason: "request_id", existing_report: row
});

const assertNoLogicalDuplicate = async (data, executor = db) => {
    const input = {
        workerId: data.worker_id,
        processId: data.process_id,
        workDate: data.work_date,
        shift: data.shift,
        machineNo: data.machine_no,
        productName: data.product_name,
        logicalDuplicateKey: data.logical_duplicate_key
    };
    const tempDuplicate = await createModel.findSimilarTempReport(input, executor);
    const approvedDuplicate = tempDuplicate ? null : await createModel.findSimilarApprovedReportWithoutRowLock(input, executor);
    const existing = tempDuplicate || approvedDuplicate;
    if (existing && !data.force_create) {
        const error = new Error("Báo cáo trùng với báo cáo đã tồn tại trong cùng ngày/ca");
        error.status = 409; error.code = "DUPLICATE_CONFIRMATION_REQUIRED"; error.isPublic = true;
        error.existing_report = existing; error.details = existing; throw error;
    }
    if (existing && data.force_create) {
        const confirmation = verifyDuplicateConfirmation(data.duplicate_confirmation_token, {
            workerId: data.worker_id, logicalDuplicateKey: data.logical_duplicate_key,
            existingReportId: existing.id, existingReportType: existing.report_type || "temp"
        });
        if (!confirmation.valid) {
            const error = new Error("Xác nhận tạo báo cáo trùng không hợp lệ hoặc đã hết hạn");
            error.status = 409; error.code = "DUPLICATE_CONFIRMATION_REQUIRED"; error.isPublic = true;
            error.existing_report = existing; throw error;
        }
    } else if (!existing && data.force_create) {
        const error = new Error("Không có báo cáo trùng hợp lệ để xác nhận tạo lần thứ hai");
        error.status = 409; error.code = "DUPLICATE_CONFIRMATION_REQUIRED"; error.isPublic = true; throw error;
    }
};
const is1205 = (error) => Number(error?.errno) === 1205 || /lock wait timeout exceeded|error 1205/i.test(String(error?.message || ""));

const recoverAfter1205 = async (data, executor = db) => {
    for (const delay of [0, 150, 500, 1000]) {
        if (delay) await sleep(delay);
        const existing = await findExistingClientRequest(data, executor);
        if (existing) return idempotent(existing);
    }
    const error = new Error("Yêu cầu gửi báo cáo đang bị một yêu cầu khác xử lý. Vui lòng bấm gửi lại.");
    error.status = 409; error.code = "PRODUCTION_SUBMISSION_CONFLICT"; error.isPublic = true;
    throw error;
};



const createSubmissionService = ({ executor = db, acquireConnection = getConnection } = {}) => {
const createAuditAfterChildrenBatch = createSubmissionAuditWriter(rollbackOrThrow, { acquireConnection });
const createCompleteReport = async (payload = {}, legacyDefects, legacyDeductions, legacyMachineLines, legacyAudit) => {
    const wrapped = payload && typeof payload === "object" && payload.data && typeof payload.data === "object";
    const raw = wrapped ? payload.data : payload;
    const data = { ...(raw || {}), worker_id: raw?.worker_id ?? raw?.workerId ?? null };
    // All underscore-prefixed controls and group identities are server-owned.
    for(const key of Object.keys(data))if(key.startsWith('_'))delete data[key];
    data.extra_data=parseExtraData(data.extra_data,true);
    for(const key of ['gc_group_request_id','gc_group_machine_count','gc_group_machine_index','gc_split_report','machine_group_request_id','machine_group_count','machine_group_index'])delete data.extra_data[key];
    const defectsInput = wrapped ? (Array.isArray(payload.defects) ? payload.defects : []) : (Array.isArray(legacyDefects) ? legacyDefects : []);
    const deductionsInput = wrapped ? (Array.isArray(payload.deductions) ? payload.deductions : []) : (Array.isArray(legacyDeductions) ? legacyDeductions : []);
    const machineLines = wrapped ? (Array.isArray(payload.machineLines) ? payload.machineLines : []) : (Array.isArray(legacyMachineLines) ? legacyMachineLines : []);
    const audit = wrapped ? (payload.audit || {}) : (legacyAudit || {});
    const workerId = Number(data.worker_id);
    if (!Number.isInteger(workerId) || workerId <= 0) { const e = new Error("Không xác định được nhân viên để tạo báo cáo"); e.status = 422; e.code = "TRAINING_SNAPSHOT_WORKER_REQUIRED"; e.isPublic = true; throw e; }
    const requestId = String(data.client_request_id || "").trim();
    if (!requestId) { const e = new Error("Thiếu mã yêu cầu gửi báo cáo"); e.status = 400; e.code = "CLIENT_REQUEST_ID_REQUIRED"; e.isPublic = true; throw e; }

    data.client_request_id=requestId;
    data.extra_data[FINGERPRINT_KEY]=fingerprint(data,defectsInput,deductionsInput,machineLines);
    const existingRequest = await findExistingClientRequest(data, executor);
    if (existingRequest) return idempotent(existingRequest);

    // Resolve the authoritative process before any CVK dispatch. A client-supplied
    // process_code (including extra_data.process_code) must never reroute an
    // XLBV report into the legacy CVK producer and bypass worker classification.
    const isLegacyCvkAlias = Number(data.process_id) === 60006;
    const requestedProcess = await query(executor,
        `SELECT process_code FROM processes WHERE id=? LIMIT 1`, [Number(data.process_id)]);
    // Legacy 60006 may alias CVK only when the ID is genuinely absent.
    // If that ID has been reassigned (including to XLBV), use its real identity.
    const legacyAliasMissing = isLegacyCvkAlias && !requestedProcess?.[0];
    const authoritativeProcess = legacyAliasMissing
        ? await query(executor, `SELECT process_code FROM processes WHERE id=? LIMIT 1`, [30002])
        : requestedProcess;
    const authoritativeCode = String(authoritativeProcess?.[0]?.process_code || "").trim().toUpperCase();
    if (!authoritativeCode) {
        const error = new Error("Không xác định được công đoạn báo cáo");
        error.status = 422; error.code = "PROCESS_CODE_NOT_FOUND"; error.isPublic = true;
        throw error;
    }
    if (authoritativeCode !== "XLBV" && Object.hasOwn(data.extra_data, "xlbv_mapping_v1")) {
        const error = new Error("Mapping XLBV không khớp công đoạn được xác nhận");
        error.status = 422; error.code = "XLBV_SUBMISSION_PROCESS_MAPPING_CONFLICT"; error.isPublic = true;
        throw error;
    }
    data.process_code = authoritativeCode;
    data._resolved_process_code = authoritativeCode;
    // New K2 submissions require explicit shortage hours; legacy reads/edits remain unchanged.
    if (authoritativeCode === "K2") {
        const { shortageHours } = require("../../shared/inspectionK2Workbook.cjs");
        const f = shortageHours(data.extra_data);
        if (!f.present || !f.valid) {
            throw Object.assign(new Error("Thiếu hoặc sai thời gian thiếu sản lượng Kiểm 2 (F)"), {
                status: 422, code: "K2_SHORTAGE_HOURS_REQUIRED", isPublic: true
            });
        }
    }
    if (authoritativeCode === "CVK") {
        data.process_id = legacyAliasMissing ? 30002 : Number(data.process_id);
        await enforceDailyWorkerHours(data, executor);
        return nonProductWorkService.createCompleteReport({ data, defects: defectsInput, deductions: deductionsInput, audit }, { acquireConnection });
    }
    data._daily_hours_machine_lines = machineLines;
    const gcWorkerGroup = authoritativeCode === "GC" && String(data.operation_mode ?? data.operationMode ?? "").toUpperCase() === "MACHINE" ? prepareGcWorkerGroup(data, requestId) : null;
    if (!gcWorkerGroup) await enforceDailyWorkerHours(data, executor, machineLines);
    else { data.extra_data = { ...data.extra_data, ...gcGroupMetadata(requestId, machineLines.length || 1) }; data._skip_daily_hours_enforcement = true; }
    // MAI records each entered production run as its own pending report, even when
    // machine and product repeat. DO/CAN/EP retain their existing grouping rules;
    // GC retains its shared-machine accounting and per-line split behavior.
    const reportMachineLines = String(data.process_code || "").trim().toUpperCase() === "MAI"
        ? machineLines
        : isMaiProcess(data) ? groupMaiMachineProductLines(machineLines, data) : machineLines;
    const splitMachines = shouldSplitMachineReports(data, reportMachineLines);
    return runSerializedSubmission(submissionQueueKey(data, machineLines), async () => {
        // No second pre-transaction idempotency lookup here: sequential retries already returned above,
        // and a concurrent duplicate is resolved authoritatively inside the transaction under the
        // client_request_id lock (findExistingClientRequest(data, parentConnection)). Each statement is one
        // Cloudflare subrequest (limit 50), so the redundant 2-statement lookup was removed.

        data.logical_duplicate_key = buildLogicalDuplicateKey({ workerId: data.worker_id, processId: data.process_id, workDate: data.work_date, shift: data.shift, operationMode: data.operation_mode ?? data.operationMode, machineNo: data.machine_no, productName: data.product_name, workType: data.work_type || data.extra_data?.work_type, machineLines });


        const resolvedProcessCode = String(data._resolved_process_code || "").trim().toUpperCase();
        const processRows = resolvedProcessCode
            ? [{ process_code: resolvedProcessCode }]
            : await query(executor, `SELECT process_code FROM processes WHERE id=? LIMIT 1`, [Number(data.process_id)]);
        data.process_code = processRows[0]?.process_code || data.process_code || null;
        if (processRows[0]?.process_code) data._resolved_process_code = String(processRows[0].process_code).trim().toUpperCase();

        const training = await resolveInitialTrainingSnapshot({ executor, workerId: data.worker_id, processId: data.process_id, workDate: data.work_date, trainingPercent: data.training_percent });
        data.training_percent_snapshot = Number(training);
        // XLBV classification is explicitly selected by the worker, never inferred
        // from product, hours or output. Persist the owner-approved v1 snapshot.
        if (String(data._resolved_process_code || "").trim().toUpperCase() === "XLBV") {
            const extra = data.extra_data || {};
            const classification = String(extra.xlbv_classification || "").trim().toUpperCase();
            if (classification) {
                const { validate } = require('../../shared/xlbvMappingCandidate.cjs');
                const { canonicalXlbvDecimals } = require('../../shared/xlbvDecimalSnapshot.cjs');
                // Persist the same precision in SQL columns and the JSON mapping.
                const canonical = canonicalXlbvDecimals(data);
                data.actual_time = canonical.actual_time;
                data.standard_output = canonical.standard_output;
                data.training_percent_snapshot = canonical.training_percent_snapshot;
                const eligibleInput = String(extra.xlbv_eligible_hours ?? "").trim();
                const eligibleHours = classification === "DIRECT" && eligibleInput !== ""
                    ? Number(eligibleInput) : classification === "DIRECT" ? NaN : 0;
                const description = String(extra.xlbv_work_description || "").trim();
                const mapping = {
                    version: "xlbv-v1", maxReportHours: 12, classification,
                    workerHours: Number(data.actual_time),
                    eligibleHours, trainingFactor: Number(data.training_percent_snapshot) / 100,
                    hourlyRate: Number(data.standard_output) || 0,
                    output: Number(data.actual_output) || 0,
                    ok: Number(data.tt_ok) || 0,
                    ng: Number(data.tt_ng) || 0,
                    description
                };
                if (!validate(mapping, { maxReportHours: mapping.maxReportHours })) {
                    throw Object.assign(new Error('Thông tin phân loại XLBV chưa hợp lệ'), {
                        status: 422, code: 'INVALID_XLBV_WORKER_MAPPING', isPublic: true
                    });
                }
                data.extra_data = { ...extra, xlbv_mapping_v1: mapping };
            } else {
                // New XLBV submissions must be explicitly classified. Existing
                // approved/historical rows are not modified by this guard.
                throw Object.assign(new Error('Thiếu lựa chọn loại công việc XLBV'), {
                    status: 422, code: 'XLBV_WORKER_CLASSIFICATION_REQUIRED', isPublic: true
                });
            }
        }
        data.standard_version_id = data.standard_version_id || null;
        data.machine_standard_id = data.machine_standard_id || null;

        const auditUserId = Number(audit?.userId || 0);
        if (!Number.isInteger(auditUserId) || auditUserId <= 0) { const e = new Error("Không xác định được người tạo báo cáo để ghi audit"); e.status = 422; e.code = "REPORT_AUDIT_ACTOR_REQUIRED"; e.isPublic = true; throw e; }

        // Preflight the exact master rows before the parent INSERT. This makes
        // it impossible to create a report that only has tt_ng/deduction_time.
        let defects;
        let deductions;
        // This preflight performs SELECT-only master-data lookups and arithmetic checks.
        // Do not open a transaction just to roll it back: on the Cloudflare/TiDB
        // Serverless HTTP driver that extra transaction lifecycle can fail independently
        // and mask the real report error as TRANSACTION_ROLLBACK_FAILED. The authoritative
        // write path below revalidates under its own transaction before inserting rows.
        const preResolvedChildren = [];
        if (splitMachines) {
            for (const [index, line] of reportMachineLines.entries()) {
                const childData = splitMachineLinePayload(data, line._source_machine_lines || [line], requestId, index, reportMachineLines.length);
                const resolved = await resolveMasterDetails(data.process_id, childData.defects, childData.deductions, executor);
                validateChildTotals(childData, resolved.defects, resolved.deductions);
                preResolvedChildren.push(resolved);
            }
            defects = [];
            deductions = [];
        } else {
            // The parent quantity is built from validated machine totals, even when
            // there is only one line and no split. Resolve the matching line
            // breakdown instead of the possibly empty/stale legacy parent array.
            const reportDefects = selectReportDefects(machineLines, defectsInput);
            const gcSingleMachine = gcWorkerGroup && reportMachineLines.length === 1 ? reportMachineLines[0] : null;
            if (gcSingleMachine) {
                data.total_time = gcSingleMachine.machine_time_hours;
                data.actual_time = gcSingleMachine.actual_time_hours;
                data.deduction_time = gcSingleMachine.deduction_time_hours;
            }
            const resolved = await resolveMasterDetails(data.process_id, reportDefects, gcSingleMachine ? gcSingleMachine.deductions : deductionsInput, executor);
            defects = resolved.defects;
            deductions = resolved.deductions;
            validateChildTotals(data, defects, deductions);
        }

        let tempId;
        const createdIds = [];
        const parentConnection = await acquireConnection();
        try {
            // Keep the report parent and every child row in ONE transaction.
            // Committing the parent first allowed a detail-write failure to leave
            // a partial report marked need_fix; a retry with the same request ID
            // then incorrectly returned that incomplete row as a successful duplicate.
            await beginReadCommittedTransaction(parentConnection);
            await createModel.lockClientRequestId(workerId, requestId, parentConnection);
            const race = await findExistingClientRequest(data, parentConnection);
            if (race) { await commit(parentConnection); return idempotent(race); }
            await createModel.lockLogicalDuplicateKey(data.logical_duplicate_key, parentConnection);
            await assertNoLogicalDuplicate(data, parentConnection);
            if (machineLines.length) {
                await createModel.lockMachineCapacityKeys(data.process_id, data.work_date, data.shift, machineLines, parentConnection);
                const capacity = await validateMachineWorkerCapacityLocked({
                    executor: parentConnection,
                    processCode: processRows[0]?.process_code,
                    processId: data.process_id,
                    machineLines,
                    workerId: data.worker_id,
                    workDate: data.work_date,
                    shift: data.shift
                });
                if (!capacity.valid) {
                    const error = new Error("Máy đã được công nhân khác đăng ký trong cùng ngày/ca. Mỗi máy chỉ được một công nhân sử dụng trong cùng ca.");
                    error.status = 422;
                    error.code = "MACHINE_WORKER_LIMIT_EXCEEDED";
                    error.isPublic = true;
                    error.details = capacity.errors;
                    throw error;
                }
            }
            try {
                if (gcWorkerGroup) {
                    await query(parentConnection, "SELECT id FROM workers WHERE id=? FOR UPDATE", [workerId]);
                    await validateGcGroupHours(parentConnection, gcWorkerGroup);
                    await createWorkerGroup(parentConnection, gcWorkerGroup);
                }
                if (splitMachines) {
                    // Keep each production run as its own report (including repeated machine/product), but batch all
                    // parent INSERTs and ID resolution into two SQL statements.
                    const groupedChildren = reportMachineLines.map((line, index) => {
                        const childLines = line._source_machine_lines || [line];
                        const childData = splitMachineLinePayload(data, childLines, requestId, index, reportMachineLines.length);
                        childData._skip_daily_hours_enforcement = Boolean(gcWorkerGroup) || index > 0;
                        if (gcWorkerGroup) childData.extra_data = { ...childData.extra_data, ...gcGroupMetadata(requestId, reportMachineLines.length, index) };
                        return { childLines, childData };
                    });
                    const groupedIds = await createModel.createMany(
                        groupedChildren.map((item) => item.childData),
                        parentConnection
                    );
                    const machineLineGroups = [];
                    const defectGroups = [];
                    const deductionGroups = [];
                    for (let index = 0; index < groupedChildren.length; index += 1) {
                        const { childLines } = groupedChildren[index];
                        tempId = groupedIds[index];
                        createdIds.push(Number(tempId));
                        // Reuse the exact master-data resolution and total validation completed
                        // in preflight. Re-querying defect_types/deduction_types for every child
                        // exhausted Cloudflare's 50-subrequest budget on four-line MAI reports.
                        const resolved = preResolvedChildren[index];
                        defectGroups.push({ tempReportId: tempId, processId: data.process_id, items: resolved.defects });
                        deductionGroups.push({ tempReportId: tempId, items: resolved.deductions });
                        // Persist the original line for each MAI run. Other supported
                        // processes may still provide grouped machine/product rows.
                        machineLineGroups.push({ tempReportId: tempId, processId: data.process_id, machineLines: [reportMachineLines[index]] });
                    }
                    await createModel.createDefectsBatch(defectGroups, parentConnection);
                    await createModel.createDeductionsBatch(deductionGroups, parentConnection);
                    // Persist every MAI machine/product line in one multi-row INSERT,
                    // rather than spending one TiDB subrequest per child report.
                    await createModel.replaceMachineLinesBatch(machineLineGroups, parentConnection);
                } else {
                    tempId = await createModel.create(data, parentConnection);
                    createdIds.push(Number(tempId));
                    await createModel.createDefects(tempId, data.process_id, defects, parentConnection);
                    await createModel.createDeductions(tempId, data.process_id, deductions, parentConnection);
                    await createModel.replaceMachineLines(tempId, machineLines, parentConnection, { isNewReport: true, processId: data.process_id }); // inserted in this transaction: no old lines to read/delete
                }
                await commit(parentConnection);
                invalidateDashboardCache();
            } catch (error) {
                await rollbackOrThrow(parentConnection, error);
                if (error?.code === "ER_DUP_ENTRY") { const existing = await findExistingClientRequest(data, executor); if (existing) return idempotent(existing); }
                if (is1205(error)) return recoverAfter1205(data, executor);
                const e = new Error(`Không thể lưu báo cáo: ${String(error?.message || error)}`);
                e.status = Number(error?.status) >= 400 ? Number(error.status) : 422;
                e.code = error?.code || "REPORT_PERSIST_FAILED";
                e.isPublic = true; e.details = error?.details || { temp_report_id: tempId || null }; throw e;
            }
        } finally { parentConnection.release(); }

        // Audit/version work stays separate so an audit failure cannot undo an
        // already committed, complete report and its NG/trừ giờ/machine details.
        let auditWarning = null;
        try {
            const auditRequestIds = createdIds.map((_, index) => splitMachines
                ? childRequestId(requestId, reportMachineLines[index]?._source_machine_lines || [reportMachineLines[index]], index)
                : requestId);
            await createAuditAfterChildrenBatch({ tempIds: createdIds, audit, data, requestIds: auditRequestIds, logicalDuplicateKey: data.logical_duplicate_key });
        } catch (error) {
            auditWarning = String(error?.message || error).slice(0,450);
            try {
                const marks = createdIds.map(() => "?").join(",");
                await query(executor, `UPDATE production_reports_temp SET review_note=? WHERE id IN (${marks})`,
                    [`Audit chưa hoàn tất: ${auditWarning}`, ...createdIds]);
            } catch {}
        }

        return { id: Number(createdIds[0] || tempId), ids: createdIds, reports: createdIds.map((id, index) => ({ id, machine_code: splitMachines ? reportMachineLines[index]?.machine_code || null : null })), duplicate: false, duplicate_reason: null, existing_report: null, logical_duplicate_key: data.logical_duplicate_key, audit_warning: auditWarning };
    });
};


return { createCompleteReport };
};
const { createCompleteReport } = createSubmissionService();
module.exports = { createCompleteReport, enforceDailyWorkerHours, createSubmissionService };
