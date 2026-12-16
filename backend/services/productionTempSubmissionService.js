const profile = require('../utils/submitProfiler');
const { lookup: lookupClientRequest } = require('./productionRequestLookup');
const {prepareGcWorkerGroup,gcGroupMetadata,createWorkerGroup}=require('./gcSubmissionAccounting');
const { enforceDailyWorkerHours } = require("../models/productionTempDailyHoursPolicy");
const { resolveMasterDetails, resolveMasterDetailsBatch } = require("./productionTempMasterDetailsService");
const { validateChildTotals } = require("../domain/productionTempChildTotals");
const { shortageHours, validateK2Hours } = require("../../shared/inspectionK2Workbook.cjs");
// Coordinates production-report submission. Data access remains in the focused model modules.
const db = require("../config/db");
const createModel = require("../models/productionTempCreateModel");
const nonProductWorkService = require("./nonProductWorkCreateService");
const { createSubmissionAuditWriter, prepareSubmissionAudit } = require("./productionTempSubmissionAuditService");
const { query, getConnection, beginReadCommittedTransaction, commit, rollback } = require("../models/productionTempModelShared");
const { resolveInitialTrainingSnapshot } = require("./trainingSnapshotService");
const { validateMachineWorkerCapacityLocked } = require("./factoryMachineRuleService");
// Source-only activation gate; not configurable by request or environment.
const { CAN_PARTICIPATION_WRITERS_READY, EP_PARTICIPATION_WRITERS_READY, participationReady } = require('../domain/canParticipationActivation');
async function lockAndCheckCanSubmissionScope(connection, scope) {
    await createModel.lockCanParticipationKeys(scope,connection);
    return require('../domain/canCapacityTransaction').checkCanCapacity({...scope,query:(sql,params)=>query(connection,sql,params)});
}
const { buildLogicalDuplicateKey } = require("./logicalDuplicateReportService");
const {
    isMaiProcess,
    shouldSplitMachineReports,
    groupMaiMachineProductLines,
    splitMachineLinePayload,
} = require("./productionMachineReportGrouping");

const { verifyDuplicateConfirmation } = require("./duplicateConfirmationService");

const { submissionQueueKey, runSerializedSubmission } = require('./productionSubmissionQueue');
const { selectReportDefects } = require("./productionTempDefectSource");
const { normalizeFirstObservations, validateFirstObservationEligibility } = require("../domain/gcKqdObservations");
const {KEY: FINGERPRINT_KEY, fingerprint, assertFingerprint} = require("./submissionRequestFingerprint");
const {parseExtraData} = require("../../shared/productionMetricPrimitives.cjs");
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


const createAuditAfterChildrenBatch = createSubmissionAuditWriter(rollbackOrThrow);

const findExistingClientRequest = async (data, executor = db) => {
    const workerId = Number(data?.worker_id);
    const requestId = String(data?.client_request_id || "").trim();
    if (!Number.isInteger(workerId) || workerId <= 0 || !requestId) return null;
    // Resolve ordinary requests and grouped per-machine submissions (GC legacy + Mài).
    // Exact child request IDs take precedence; a group retry returns every child report.
    const matches = await lookupClientRequest(executor, query, workerId, requestId);
    const exact = matches.find((row) => String(row.client_request_id || "") === requestId);
    if (exact) { assertFingerprint([exact], data.extra_data?.[FINGERPRINT_KEY]); const {request_fingerprint,...publicRow}=exact; return publicRow; }
    if (!matches.length) return null;
    const grouped = matches.filter((row) =>
        String(row.gc_group_request_id || "") === requestId
        || String(row.machine_group_request_id || "") === requestId
    );
    if (!grouped.length) return null;
    assertFingerprint(grouped, data.extra_data?.[FINGERPRINT_KEY]);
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
    // CAN's final interval is mutable through edit/restore. A historical
    // logical key is not authoritative for occupancy after those mutations.
    // The transaction's capacity admission rejects exact and partial overlap,
    // including legacy rows; the request fingerprint still guards retries.
    if (participationReady(data.process_id,data.process_code)) return;
    const candidate = await createModel.findSimilarTempReport({...input, includeApprovedCandidate: true}, executor);
    // The original lookup shape is retained for compatibility with existing
    // adapters; only the explicit combined result may skip the approved read.
    const combined = candidate && Object.prototype.hasOwnProperty.call(candidate, 'approvedCandidate');
    const tempDuplicate = combined ? candidate.report : candidate;
    const approvedDuplicate = tempDuplicate || (combined && !candidate.approvedCandidate)
        ? null : await createModel.findSimilarApprovedReportWithoutRowLock(input, executor);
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
const persistenceError = (error) => {
    // Only explicitly public domain errors may expose their message and details.
    // SQL/driver errors can contain bound values, schema names and query text.
    const publicError = error?.isPublic === true && Number(error.status) >= 400 && Number(error.status) < 500;
    const e = new Error(publicError ? String(error.message) : "Không thể lưu báo cáo. Vui lòng thử lại.");
    e.status = publicError ? Number(error.status) : 500;
    e.code = publicError ? (error.code || "REPORT_PERSIST_FAILED") : "REPORT_PERSIST_FAILED";
    e.isPublic = true;
    if (publicError && error.details != null) e.details = error.details;
    return e;
};

const is1205 = (error) => Number(error?.errno) === 1205 || /lock wait timeout exceeded|error 1205/i.test(String(error?.message || ""));

const is1213 = (error) => Number(error?.errno) === 1213 || error?.code === "ER_LOCK_DEADLOCK";
const isSubmissionLockConflict = (error) => is1205(error) || is1213(error);

// Reconcile only; do not replay a transaction or infer successful commit from
// a driver error. The client can retry using the same idempotency key.
const recoverAfter1205 = async (data) => {
    for (const delay of [0, 150, 500, 1000]) {
        if (delay) await sleep(delay);
        const existing = await findExistingClientRequest(data);
        if (existing) return idempotent(existing);
    }
    const error = new Error("Yêu cầu gửi báo cáo đang bị một yêu cầu khác xử lý. Vui lòng bấm gửi lại.");
    error.status = 409; error.code = "PRODUCTION_SUBMISSION_CONFLICT"; error.isPublic = true;
    throw error;
};



const validatedProcessCodes = new WeakMap();
// Only the server controller calls this entry point after master validation.
// A JSON property on the request cannot populate the private WeakMap.
const createValidatedReport = (payload, processCode) => {
    validatedProcessCodes.set(payload, { processId: Number(payload.data.process_id), code: String(processCode || '').trim().toUpperCase() });
    return createCompleteReport(payload);
};
const createCompleteReport = async (payload = {}, legacyDefects, legacyDeductions, legacyMachineLines, legacyAudit) => {
    const wrapped = payload && typeof payload === "object" && payload.data && typeof payload.data === "object";
    const raw = wrapped ? payload.data : payload;
    const data = { ...(raw || {}), worker_id: raw?.worker_id ?? raw?.workerId ?? null };
    // All underscore-prefixed persistence controls are server-owned, including
    // daily-hours skip flags. Never forward caller-supplied internal metadata.
    for (const key of Object.keys(data)) if (key.startsWith('_')) delete data[key];
    const defectsInput = wrapped ? (Array.isArray(payload.defects) ? payload.defects : []) : (Array.isArray(legacyDefects) ? legacyDefects : []);
    const deductionsInput = wrapped ? (Array.isArray(payload.deductions) ? payload.deductions : []) : (Array.isArray(legacyDeductions) ? legacyDeductions : []);
    const machineLines = wrapped ? (Array.isArray(payload.machineLines) ? payload.machineLines : []) : (Array.isArray(legacyMachineLines) ? legacyMachineLines : []);
    const audit = wrapped ? (payload.audit || {}) : (legacyAudit || {});
    const workerId = Number(data.worker_id);
    if (!Number.isInteger(workerId) || workerId <= 0) { const e = new Error("Không xác định được nhân viên để tạo báo cáo"); e.status = 422; e.code = "TRAINING_SNAPSHOT_WORKER_REQUIRED"; e.isPublic = true; throw e; }
    const requestId = String(data.client_request_id || "").trim();
    data.client_request_id = requestId;
    if (!requestId) { const e = new Error("Thiếu mã yêu cầu gửi báo cáo"); e.status = 400; e.code = "CLIENT_REQUEST_ID_REQUIRED"; e.isPublic = true; throw e; }

    const requestFingerprint = fingerprint(data, defectsInput, deductionsInput, machineLines);
    data.extra_data = {...parseExtraData(data.extra_data,true),[FINGERPRINT_KEY]:requestFingerprint};
    const existingRequest = await profile.within('idempotency',()=>findExistingClientRequest(data));
    if (existingRequest) return idempotent(existingRequest);

    const trusted = validatedProcessCodes.get(payload);
    validatedProcessCodes.delete(payload);
    const authoritativeProcess = trusted?.processId === Number(data.process_id) && trusted.code
        ? [{ process_code: trusted.code }]
        : await query(db, `SELECT process_code FROM processes WHERE id=? LIMIT 1`, [Number(data.process_id)]);
    const authoritativeCode = String(authoritativeProcess?.[0]?.process_code || "").trim().toUpperCase();
    if (!authoritativeCode) {
        const error = new Error("Không xác định được công đoạn báo cáo");
        error.status = 422; error.code = "PROCESS_CODE_NOT_FOUND"; error.isPublic = true;
        throw error;
    }
    if (participationReady(data.process_id,authoritativeCode)) {
        if (machineLines.length!==1 || String(data.operation_mode || data.operationMode || '').toUpperCase()!=='MACHINE') {
            throw Object.assign(new Error('CAN/EP: báo cáo mới cần đúng một máy'),{status:422,code:'CAN_CAPACITY_SCOPE_INVALID',isPublic:true});
        }
        const capacity = require('../domain/factoryMachineRuleService').validateCanParticipation({
            machineLines, workerId, workDate:data.work_date, shift:data.shift,
            totalTime:data.total_time, actualTime:data.actual_time, deductionTime:data.deduction_time
        });
        if (!capacity.valid) throw Object.assign(new Error('CAN/EP: dữ liệu thời lượng không hợp lệ'),{
            status:422,code:'MACHINE_WORKER_LIMIT_EXCEEDED',isPublic:true,details:capacity.errors
        });
    }
    data.process_code = authoritativeCode;
    data._resolved_process_code = authoritativeCode;
    data.extra_data = normalizeFirstObservations(data.extra_data, authoritativeCode, data.operation_type ?? data.operationType, machineLines, data.product_name);
    await validateFirstObservationEligibility(data.extra_data, data.process_id, (sql, params) => query(db, sql, params));
    if (Number(data.process_id) === 60006 || Number(data.process_id) === 30002 || authoritativeCode === "CVK") {
        data.process_id = 30002; data.process_code = "CVK";
        await enforceDailyWorkerHours(data, db, [], "CVK");
        return nonProductWorkService.createCompleteReport({ data, defects: defectsInput, deductions: deductionsInput, audit }, requestFingerprint);
    }
    const k2 = authoritativeCode === 'K2' ? shortageHours(data.extra_data) : { present: false, valid: true };
    if (!k2.valid || (k2.present && !validateK2Hours(data).valid)) {
        const e = new Error('Hợp đồng giờ Kiểm 2 không hợp lệ'); e.status = 422; e.isPublic = true; throw e;
    }
    if (k2.present && machineLines.length) {
        const line = machineLines[0];
        const same = (a, b) => a != null && b != null && Math.abs(Number(a) - Number(b)) <= .02;
        if (machineLines.length !== 1 || !same(line.machine_time_hours, data.total_time) ||
            !same(line.actual_time_hours, data.actual_time) || !same(line.deduction_time_hours, data.deduction_time)) {
            const e = new Error('Giờ máy Kiểm 2 không khớp báo cáo'); e.status = 422; e.isPublic = true; throw e;
        }
    }
    await enforceDailyWorkerHours(data, db, machineLines, authoritativeCode);
    data._daily_hours_machine_lines = machineLines;
    // MAI records each entered production run as its own pending report, even when
    // machine and product repeat. DO/CAN/EP retain their existing grouping rules;
    // GC retains its shared-machine accounting and per-line split behavior.
    const reportMachineLines = String(data.process_code || "").trim().toUpperCase() === "MAI"
        ? machineLines
        : isMaiProcess(data) ? groupMaiMachineProductLines(machineLines) : machineLines;
    const splitMachines = shouldSplitMachineReports(data, reportMachineLines);
    const gcWorkerGroup=authoritativeCode==='GC' && machineLines.length ? prepareGcWorkerGroup(data,requestId) : null;
    if(gcWorkerGroup) data.extra_data={...data.extra_data,...gcGroupMetadata(requestId,reportMachineLines.length)};
    return runSerializedSubmission(submissionQueueKey(data, machineLines), async () => {
        // No second pre-transaction idempotency lookup here: sequential retries already returned above,
        // and a concurrent duplicate is resolved authoritatively inside the transaction under the
        // client_request_id lock (findExistingClientRequest(data, parentConnection)). Each statement is one
        // Cloudflare subrequest (limit 50), so the redundant 2-statement lookup was removed.

        data.logical_duplicate_key = buildLogicalDuplicateKey({ workerId: data.worker_id, processId: data.process_id, workDate: data.work_date, shift: data.shift, operationMode: data.operation_mode ?? data.operationMode, machineNo: data.machine_no, productName: data.product_name, workType: data.work_type || data.extra_data?.work_type, machineLines });


        // Only use the immutable, request-local code established above.
        data.process_code = authoritativeCode;
        data._resolved_process_code = authoritativeCode;

        // Keep the live training read, master-detail preflight and write on one
        // request-owned connection. Preflight is still autocommit: BEGIN stays
        // after validation, and recovery still uses the pool only after release.
        let tempId;
        let recoveryError = null;
        const createdIds = [];
        const parentConnection = await getConnection();
        let endTransaction = () => {};
        let transactionAttempted = false;
        try {
            const training = await profile.within('master_data',()=>resolveInitialTrainingSnapshot({ executor: parentConnection, workerId: data.worker_id, processId: data.process_id, workDate: data.work_date, trainingPercent: data.training_percent }));
            data.training_percent_snapshot = Number(training);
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
                const children = reportMachineLines.map((line, index) =>
                    splitMachineLinePayload(data, line._source_machine_lines || [line], requestId, index, reportMachineLines.length));
                const resolvedChildren = await resolveMasterDetailsBatch(data.process_id, children, parentConnection);
                for (const [index, childData] of children.entries()) {
                    const resolved = resolvedChildren[index];
                    validateChildTotals(childData, resolved.defects, resolved.deductions);
                    childData._skip_daily_hours_enforcement = index > 0;
                    preResolvedChildren.push({ childData, resolved });
                }
                defects = [];
                deductions = [];
            } else {
                // The parent quantity is built from validated machine totals, even when
                // there is only one line and no split. Resolve the matching line
                // breakdown instead of the possibly empty/stale legacy parent array.
                const reportDefects = selectReportDefects(machineLines, defectsInput);
                const resolved = k2.present && machineLines.length
                    ? await resolveMasterDetails(data.process_id, reportDefects, machineLines[0].deductions, parentConnection)
                    : await resolveMasterDetails(data.process_id, reportDefects, deductionsInput, parentConnection);
                defects = resolved.defects;
                deductions = resolved.deductions;
                validateChildTotals(data, defects, deductions);
            }

            // The validated child payload already owns its exact persisted request ID.
            // Reuse it for audit instead of hashing the same machine/product/index
            // again while the transaction owns a connection and locks.
            const auditRequestIds = splitMachines
                ? preResolvedChildren.map(({ childData }) => childData.client_request_id)
                : [requestId];
            const preparedAudit = typeof prepareSubmissionAudit === 'function' ? prepareSubmissionAudit({audit, data, requestIds: auditRequestIds, logicalDuplicateKey: data.logical_duplicate_key}) : undefined;
            transactionAttempted = true;
            // Keep the report parent and every child row in ONE transaction.
            // Committing the parent first allowed a detail-write failure to leave
            // a partial report marked need_fix; a retry with the same request ID
            // then incorrectly returned that incomplete row as a successful duplicate.
            endTransaction = profile.start('transaction');
            await beginReadCommittedTransaction(parentConnection);
            await createModel.lockClientRequestId(workerId, requestId, parentConnection);
            const race = await profile.within('idempotency',()=>findExistingClientRequest(data, parentConnection));
            if (race) {
                // This branch is read-only apart from the admission lock. No report
                // was inserted, so a failed COMMIT must not be treated as a new write.
                await rollbackOrThrow(parentConnection);
                return idempotent(race);
            }
            await createModel.lockLogicalDuplicateKey(data.logical_duplicate_key, parentConnection);
            await assertNoLogicalDuplicate(data, parentConnection);
            // CAN-01: staged caller integration. Keep disabled until every CAN
            // writer shares the same lock order and duration contract.
            if (participationReady(data.process_id,authoritativeCode)) {
                const capacity = await lockAndCheckCanSubmissionScope(parentConnection, {
                    processId:data.process_id,machineLines, workerId, workDate: data.work_date, shift: data.shift,
                    totalTime:data.total_time, actualTime:data.actual_time, deductionTime:data.deduction_time
                });
                if (!capacity.valid) {
                    throw Object.assign(new Error("CAN/EP: tổng thời lượng máy hoặc công nhân không hợp lệ trong ngày/ca"), {
                        status: 422, code: "MACHINE_WORKER_LIMIT_EXCEEDED",
                        isPublic: true, details: capacity.errors
                    });
                }
            } else if (machineLines.length) {
                if (authoritativeCode === 'GC') {
                    // The four-machine rule spans reports, including disjoint
                    // machines. Serialize the worker before reading occupancy.
                    // Pending edits already acquire the worker row before machine locks.
                    await query(parentConnection, 'SELECT id FROM workers WHERE id=? FOR UPDATE', [workerId]);
                }
                await createModel.lockMachineCapacityKeys(data.process_id, data.work_date, data.shift, machineLines, parentConnection);
                if(authoritativeCode==='GC'){
                    const eventIds=new Set();
                    for(const line of machineLines){
                        if(line.machine_event_id==null)continue;
                        const id=await require('./machineProductionEventService').validateGcSubmissionEvent({
                            query:(sql,params)=>query(parentConnection,sql,params),
                            processId:data.process_id,workDate:data.work_date,shift:data.shift,line,workerId,lock:true
                        });
                        if(eventIds.has(id))throw Object.assign(new Error('Một báo cáo không được lặp sự kiện máy'),{status:422,code:'MACHINE_EVENT_DUPLICATE',isPublic:true});
                        eventIds.add(id);
                    }
                }
                const capacity = await validateMachineWorkerCapacityLocked({
                    executor: parentConnection,
                    processCode: authoritativeCode,
                    processId: data.process_id,
                    machineLines,
                    workerId: data.worker_id,
                    workDate: data.work_date,
                    shift: data.shift
                });
                if (!capacity.valid) {
                    const error = new Error(authoritativeCode === 'GC'
                        ? "Gia công: vượt giới hạn máy hoặc tổng thời lượng tham gia trong ngày/ca."
                        : "Máy đã được công nhân khác đăng ký trong cùng ngày/ca. Mỗi máy chỉ được một công nhân sử dụng trong cùng ca.");
                    error.status = 422;
                    error.code = "MACHINE_WORKER_LIMIT_EXCEEDED";
                    error.isPublic = true;
                    error.details = capacity.errors;
                    throw error;
                }
            }
            try {
                // Persist exactly one independent worker group after retry admission,
                // on the same transaction as every child and audit record.
                if(gcWorkerGroup){
                    await require('./gcGroupHoursValidator').validateGcGroupHours(parentConnection,gcWorkerGroup);
                    await createWorkerGroup(parentConnection,gcWorkerGroup);
                }
                if (splitMachines) {
                    // Keep each production run as its own report (including repeated machine/product), but batch all
                    // parent INSERTs and ID resolution into two SQL statements.
                    // Reuse the validated child payload; no second hashing, grouping or
                    // quantity calculation while the transaction holds locks.
                    const groupedChildren = preResolvedChildren;
                    const groupedIds = await createModel.createMany(
                        groupedChildren.map((item) => item.childData),
                        parentConnection
                    );
                    const machineLineGroups = [];
                    const defectGroups = [];
                    const deductionGroups = [];
                    for (let index = 0; index < groupedChildren.length; index += 1) {
                        tempId = groupedIds[index];
                        createdIds.push(Number(tempId));
                        // Reuse the exact master-data resolution and total validation completed
                        // in preflight. Re-querying defect_types/deduction_types for every child
                        // exhausted Cloudflare's 50-subrequest budget on four-line MAI reports.
                        const { resolved } = preResolvedChildren[index];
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
                await profile.measure('audit', () => createAuditAfterChildrenBatch({ tempIds: createdIds, audit, data, requestIds: auditRequestIds, logicalDuplicateKey: data.logical_duplicate_key, preparedAudit, connection: parentConnection }));
                await commit(parentConnection);
            } catch (error) {
                await rollbackOrThrow(parentConnection, error);
                // Recovery reads use the pool. Never acquire another connection
                // while this failed write still owns its transaction connection.
                // At pool saturation that creates a circular wait across requests.
                if (error?.commitOutcomeUnknown || error?.code === "ER_DUP_ENTRY" || isSubmissionLockConflict(error)) {
                    recoveryError = error;
                } else {
                    throw persistenceError(error);
                }
            }
        } catch (error) {
            // A failed preflight never started a transaction. Preserve its
            // original validation/read error and do not run write recovery.
            if (!transactionAttempted) throw error;
            // Admission checks also hold row locks. Resolve the transaction before
            // returning a rejected submission's connection to the pool.
            if (parentConnection.__ktcTransactionActive) await rollbackOrThrow(parentConnection, error);
            // Lock acquisition itself can time out before the first INSERT.
            // Recover at the same released-connection boundary as write errors.
            if (error?.commitOutcomeUnknown || isSubmissionLockConflict(error)) recoveryError = error;
            else throw error;
        } finally {
            endTransaction();
            try { await parentConnection.release(); }
            catch (releaseError) {
                // Cleanup failure must not mask a confirmed commit or the original error.
                console.error("[KTC][REPORT] connection release failed", releaseError?.code || releaseError?.name);
                if (typeof parentConnection.destroy === "function") {
                    try { await parentConnection.destroy(); }
                    catch (discardError) { console.error("[KTC][REPORT] connection discard failed", discardError?.code || discardError?.name); }
                }
            }
        }

        // The transaction connection has been released by finally before any
        // pool-backed recovery query or retry delay. A recovered duplicate
        // must not create a second set of audit/version rows.
        if (recoveryError) {
            if (recoveryError.commitOutcomeUnknown) {
                // Only a fresh committed read can establish success. For a grouped
                // submission, require every expected child identity, not a partial match.
                for (const delay of [0, 150, 500, 1000]) {
                    if (delay) await sleep(delay);
                    const existing = await findExistingClientRequest(data);
                    if (!existing) continue;
                    const recovered = idempotent(existing);
                    const expected = splitMachines ? reportMachineLines.length : 1;
                    if (recovered.ids.length !== expected || new Set(recovered.ids).size !== expected) continue;
                    if (createdIds.length && (createdIds.length !== expected || createdIds.some(id => !recovered.ids.includes(id)))) continue;
                    return recovered;
                }
                const uncertain = Object.assign(new Error("Chưa xác định được kết quả lưu báo cáo. Vui lòng gửi lại cùng mã yêu cầu."), {status:409,code:"PRODUCTION_SUBMISSION_COMMIT_UNKNOWN",isPublic:true,commitOutcomeUnknown:true});
                throw uncertain;
            }
            if (recoveryError.code === "ER_DUP_ENTRY") {
                const existing = await findExistingClientRequest(data);
                if (existing) return idempotent(existing);
                if (!isSubmissionLockConflict(recoveryError)) throw persistenceError(recoveryError);
            }
            return recoverAfter1205(data);
        }

        return { id: Number(createdIds[0] || tempId), ids: createdIds, reports: createdIds.map((id, index) => ({ id, machine_code: splitMachines ? reportMachineLines[index]?.machine_code || null : null })), duplicate: false, duplicate_reason: null, existing_report: null, logical_duplicate_key: data.logical_duplicate_key, audit_warning: null };
    });
};


module.exports = { createCompleteReport, createValidatedReport, enforceDailyWorkerHours };
