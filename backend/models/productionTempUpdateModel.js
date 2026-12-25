const { shortageHours, countedNg, FIELD, validateK2Hours } = require('../../shared/inspectionK2Workbook.cjs');
const gcAccounting = require("../services/gcAccountingSnapshotService");
const { parseExtraData, validProcessQuantity, quantityUnits } = require("../../shared/productionMetricPrimitives.cjs");
const { checkDailyHours } = require("./productionTempDailyHoursPolicy");
const AuditService = require("../services/auditService");
const createModel = require("./productionTempCreateModel");
const { recalculateReportOutput } = require("../utils/productionOutputCalculation");
const { validateMachineLines, createMachineLineValidator } = require("../services/machineLineValidationService");
const { query, getConnection, beginReadCommittedTransaction, commit, rollback, editableFields } = require("./productionTempModelShared");
const { validateMachineWorkerCapacityLocked } = require("../domain/factoryMachineRuleService");

const { WORKER_EDIT_TIME_LIMIT_ENABLED, WORKER_EDIT_WINDOW_MS, WORKER_EDITABLE_STATUSES, getWorkerEditWindowStart } = require("../utils/workerEditWindowPolicy");

module.exports = {
    async updateReport(id, data, changedBy, reason = null, options = {}) {
        const connection = options.connection || await getConnection();
        const ownsTransaction = !options.connection;
        try {
            if (ownsTransaction) await beginReadCommittedTransaction(connection);
            const { isAdmin = false, workerId = null } = options;
            const isWorkerEdit = Number(workerId) > 0;
            const scopeJoin = isAdmin || isWorkerEdit ? "" : "JOIN manager_processes mp ON mp.process_id = pr.process_id";
            const scopeWhere = isAdmin ? "" : isWorkerEdit ? "AND pr.worker_id = ?" : "AND mp.manager_id = ?";
            const rows = await query(connection, `SELECT pr.* FROM production_reports_temp pr ${scopeJoin} WHERE pr.id = ? ${scopeWhere} FOR UPDATE`, isAdmin ? [id] : isWorkerEdit ? [id, workerId] : [id, changedBy]);
            const current = rows[0];
            if (!current) throw new Error("Không tìm thấy báo cáo hoặc ngoài phạm vi phụ trách");
            if (current.status === "approved") throw new Error("Báo cáo đã duyệt không thể sửa ở bảng tạm");
            if (current.status === "deleted") throw Object.assign(new Error("Báo cáo đã xóa không thể chỉnh sửa"), { status: 409, code: "TEMP_REPORT_STATUS_NOT_EDITABLE", isPublic: true });

            // Serialize every daily-hours mutation on the worker row. The lock
            // is shared with create() so concurrent edits/creates cannot both
            // read the same daily total and then push it above 12 hours.
            if (Number.isInteger(Number(current.worker_id)) && Number(current.worker_id) > 0) {
                await query(connection, `SELECT id FROM workers WHERE id=? FOR UPDATE`, [Number(current.worker_id)]);
            }

            if (isWorkerEdit) {
                const status = String(current.status || "").trim().toLowerCase();
                if (!WORKER_EDITABLE_STATUSES.includes(status)) {
                    const error = new Error("Trạng thái báo cáo không cho phép công nhân chỉnh sửa.");
                    error.status = 422; error.code = "TEMP_REPORT_STATUS_NOT_EDITABLE"; error.isPublic = true;
                    throw error;
                }
                // Ownership is enforced in SELECT ... WHERE pr.worker_id = ? FOR UPDATE.
                // Keep the edit-window algorithm for reactivation, but skip its
                // restriction while the temporary policy flag is disabled.
                if (WORKER_EDIT_TIME_LIMIT_ENABLED) {
                    const windowStart = getWorkerEditWindowStart(current);
                    if (!Number.isFinite(windowStart.startMs)) {
                        const error = new Error("Không xác định được thời điểm tạo báo cáo để kiểm tra thời gian sửa.");
                        error.status = 422; error.code = "TEMP_REPORT_EDIT_TIME_INVALID"; error.isPublic = true;
                        throw error;
                    }
                    const remainingMs = windowStart.startMs + WORKER_EDIT_WINDOW_MS - Date.now();
                    if (remainingMs <= 0) {
                        const error = new Error(windowStart.fromRejection
                            ? "Báo cáo bị từ chối chỉ được sửa trong vòng 10 phút kể từ lúc bị từ chối."
                            : "Báo cáo chỉ được sửa trong vòng 10 phút kể từ lúc tạo.");
                        error.status = 422; error.code = "TEMP_REPORT_EDIT_WINDOW_EXPIRED"; error.isPublic = true;
                        error.details = { created_at: current.created_at, window_started_at: windowStart.value, window_from: windowStart.fromRejection ? "rejection" : "creation", edit_window_ms: WORKER_EDIT_WINDOW_MS };
                        throw error;
                    }
                }
            }

            if (!options.expectedUpdatedAt) {
                const error = new Error("Thiếu phiên bản báo cáo. Vui lòng tải lại báo cáo trước khi sửa.");
                error.status = 409; error.code = "TEMP_REPORT_VERSION_REQUIRED"; error.isPublic = true;
                throw error;
            }
            if (options.expectedUpdatedAt && new Date(options.expectedUpdatedAt).getTime() !== new Date(current.updated_at).getTime()) {
                const error = new Error("Báo cáo đã thay đổi sau khi bạn mở. Hãy tải lại dữ liệu trước khi sửa hoặc gửi lại.");
                error.status = 409; error.code = "TEMP_REPORT_VERSION_CONFLICT"; throw error;
            }
            gcAccounting.assertIndividualGcEdit(current,data);
            const k2 = Number(current.process_id) === 5;
            const oldF = k2 ? shortageHours(current.extra_data) : {present:false,valid:true};
            const nextF = k2 && Object.hasOwn(data,'extra_data') ? shortageHours(data.extra_data) : {present:false,valid:true};
            if (!oldF.valid || !nextF.valid) throw Object.assign(new Error('Metadata Kiểm 2 không hợp lệ'),{status:422,isPublic:true});
            const explicitK2 = k2 && (oldF.present || nextF.present);
            if (explicitK2 && Object.hasOwn(data,'extra_data')) data.extra_data = {...parseExtraData(current.extra_data,true),...parseExtraData(data.extra_data,true),[FIELD]:nextF.present?nextF.value:oldF.value};
            if (Object.prototype.hasOwnProperty.call(data,"extra_data")) {
                const extra=require('../services/submissionRequestFingerprint').preserveFingerprint(current.extra_data,data.extra_data);
                data.extra_data = JSON.stringify(Number(current.process_id)===1?gcAccounting.preserveGroupIdentity(parseExtraData(current.extra_data,true),extra):extra);
            }
            const resubmittingRejected = isWorkerEdit && current.status === "rejected";
            // The row was just read FOR UPDATE above; reuse it instead of a second identical SELECT.
            const oldSnapshot = await AuditService.loadTempReportSnapshot(id, connection, { report: current });
            const hasDeductions = Object.prototype.hasOwnProperty.call(data, "deductions");
            const hasDefects = Object.prototype.hasOwnProperty.call(data, "defects");
            const hasMachineLines = Object.prototype.hasOwnProperty.call(data, "machine_lines");
            const deductions = Array.isArray(data.deductions) ? data.deductions : [];
            const defects = Array.isArray(data.defects) ? data.defects : [];
            const can = Number(current.process_id) === 8;
            if (can && defects.some(item => !validProcessQuantity(item?.quantity, "CAN"))) {
                throw Object.assign(new Error("Chi tiết NG Cán không hợp lệ"), {status:422,code:"NG_DETAIL_QUANTITY_INVALID",isPublic:true});
            }
            await require("../services/customReportCategoryService").ensureCustomReportCategories({
                processId: Number(current.process_id), defects, deductions,
                query: (sql, params) => query(connection, sql, params),
            });
            // Resolve all deduction/defect masters in at most one query per table.
            // Per-item SELECTs multiplied TiDB HTTP subrequests and could exhaust
            // the Cloudflare Worker budget before the report version was written.
            const deductionIds = [...new Set(deductions.map((item) => Number(item.deduction_type_id) || 0).filter(Boolean))];
            const deductionNames = [...new Set(deductions.map((item) => String(item.deduction_name || "").trim()).filter(Boolean))];
            const deductionClauses = [];
            const deductionParams = [Number(current.process_id)];
            if (deductionIds.length) { deductionClauses.push(`id IN (${deductionIds.map(() => "?").join(",")})`); deductionParams.push(...deductionIds); }
            if (deductionNames.length) { deductionClauses.push(`deduction_name IN (${deductionNames.map(() => "?").join(",")})`); deductionParams.push(...deductionNames); }
            const deductionMaster = deductionClauses.length
                ? await query(connection, `SELECT id,deduction_name,status FROM deduction_types WHERE process_id=? AND (${deductionClauses.join(" OR ")}) ORDER BY CASE WHEN status='active' THEN 0 ELSE 1 END,id`, deductionParams)
                : [];
            const deductionById = new Map(deductionMaster.map((row) => [Number(row.id), row]));
            const deductionByName = new Map();
            for (const row of deductionMaster) {
                const key = String(row.deduction_name || "").trim();
                if (key && !deductionByName.has(key)) deductionByName.set(key, row);
            }
            const normalizedDeductions = deductions.map((item) => {
                const requestedId = Number(item.deduction_type_id) || 0;
                const master = (requestedId && deductionById.get(requestedId)) || deductionByName.get(String(item.deduction_name || "").trim());
                if (!master) throw new Error(`Nội dung thời gian trừ "${String(item.deduction_name || "").trim() || "không xác định"}" không tồn tại trong công đoạn`);
                return { deduction_type_id: Number(master.id), hours: Math.max(0, Number(item.hours) || 0) };
            });

            const defectIds = [...new Set(defects.map((item) => Number(item.defect_type_id) || 0).filter(Boolean))];
            const defectNames = [...new Set(defects.map((item) => String(item.defect_name || "").trim()).filter(Boolean))];
            const defectClauses = [];
            const defectParams = [Number(current.process_id)];
            if (defectIds.length) { defectClauses.push(`id IN (${defectIds.map(() => "?").join(",")})`); defectParams.push(...defectIds); }
            if (defectNames.length) { defectClauses.push(`defect_name IN (${defectNames.map(() => "?").join(",")})`); defectParams.push(...defectNames); }
            const defectMaster = defectClauses.length
                ? await query(connection, `SELECT id,defect_name,defect_code,status FROM defect_types WHERE process_id=? AND (${defectClauses.join(" OR ")}) ORDER BY CASE WHEN status='active' THEN 0 ELSE 1 END,id`, defectParams)
                : [];
            const defectById = new Map(defectMaster.map((row) => [Number(row.id), row]));
            const defectByName = new Map();
            for (const row of defectMaster) {
                const key = String(row.defect_name || "").trim();
                if (key && !defectByName.has(key)) defectByName.set(key, row);
            }
            const normalizedDefects = defects.map((item) => {
                const requestedId = Number(item.defect_type_id) || 0;
                const master = (requestedId && defectById.get(requestedId)) || defectByName.get(String(item.defect_name || "").trim());
                if (!master) throw new Error(`Loại NG "${String(item.defect_name || "").trim() || "không xác định"}" không tồn tại trong công đoạn`);
                return { defect_type_id: Number(master.id), quantity: can ? quantityUnits(item.quantity, "CAN") : Math.max(0, Math.trunc(Number(item.quantity) || 0)) };
            });
            const deductionTotals = new Map();
            for (const item of normalizedDeductions) deductionTotals.set(item.deduction_type_id, (deductionTotals.get(item.deduction_type_id) || 0) + item.hours);
            normalizedDeductions.length = 0;
            normalizedDeductions.push(...[...deductionTotals.entries()].filter(([, value]) => value > 0).map(([deduction_type_id, hours]) => ({ deduction_type_id, hours })));
            const defectTotals = new Map();
            for (const item of normalizedDefects) defectTotals.set(item.defect_type_id, (defectTotals.get(item.defect_type_id) || 0) + item.quantity);
            normalizedDefects.length = 0;
            normalizedDefects.push(...[...defectTotals.entries()].filter(([, value]) => value > 0).map(([defect_type_id, quantity]) => ({ defect_type_id, quantity: can ? quantity / 100 : Math.trunc(quantity) })));
            if (hasDeductions) {
                data.deduction_time = normalizedDeductions.reduce((sum, item) => sum + item.hours, 0);
                data.actual_time = Math.max(0, Number(Object.prototype.hasOwnProperty.call(data, "actual_time") ? data.actual_time : current.actual_time) || 0);
                if (!explicitK2) data.total_time = data.actual_time + data.deduction_time;
            }
            // Machine reports: NG lives on the machine lines and the controller already set tt_ng to their
            // total. The parent defect list is only the worker-declared list and must not overwrite it
            // (create() stores the controller total as-is; edit must stay consistent with that).
            const machineLinesOwnNg = (hasMachineLines && Array.isArray(data.machine_lines) && data.machine_lines.length > 0)
                || (!hasMachineLines && String(current.operation_mode || "").toUpperCase() === "MACHINE");
            if (hasDefects) {
                if (!machineLinesOwnNg) data.tt_ng = explicitK2 ? countedNg(normalizedDefects.map(item=>({...item,defect_name:defectById.get(Number(item.defect_type_id))?.defect_name}))) : can ? normalizedDefects.reduce((sum, item) => sum + quantityUnits(item.quantity, "CAN"), 0) / 100 : normalizedDefects.reduce((sum, item) => sum + item.quantity, 0);
                if (!hasMachineLines) {
                    // The normalized defect ids all came from defectMaster above.
                    const calculationDefects = normalizedDefects.map((item) => ({ ...item, defect_code: defectById.get(Number(item.defect_type_id))?.defect_code || null, defect_name: defectById.get(Number(item.defect_type_id))?.defect_name || null }));
                    const output = recalculateReportOutput({ ttOk: Object.prototype.hasOwnProperty.call(data, "tt_ok") ? Number(data.tt_ok || 0) : Number(current.tt_ok || 0), defects: calculationDefects, processId: current.process_id });
                    data.tt_ok = output.ttOk; data.actual_output = explicitK2 && !machineLinesOwnNg ? output.ttOk + data.tt_ng : output.actualOutput;
                }
            }
            // Resolve from the persisted process ID, not a caller-supplied hint:
            // an incorrect options.processCode must never bypass XLBV mapping.
            const processRows = await query(connection, `SELECT process_code FROM processes WHERE id=? LIMIT 1`, [Number(current.process_id)]);
            const resolvedProcessCode = String(processRows?.[0]?.process_code || '').trim().toUpperCase();
            const persistedExtra = parseExtraData(current.extra_data, true);
            const patchExtra = Object.hasOwn(data, "extra_data") ? parseExtraData(data.extra_data, true) : {};
            // A legacy or incorrectly reassigned row carrying an XLBV mapping
            // must never be edited as an ordinary process. Do not infer a new
            // classification or strip the historical snapshot.
            if (resolvedProcessCode !== "XLBV"
                && (Object.hasOwn(persistedExtra, "xlbv_mapping_v1")
                    || Object.hasOwn(patchExtra, "xlbv_mapping_v1"))) {
                throw Object.assign(new Error('Báo cáo chứa mapping XLBV nhưng công đoạn không khớp'), {
                    status: 422, code: 'XLBV_TEMP_PROCESS_MAPPING_CONFLICT', isPublic: true
                });
            }
            // Rebuild XLBV v1 from the worker's explicit classification and the
            // final edited quantities, never accept a stale/client-injected snapshot.
            if (resolvedProcessCode === "XLBV") {
                const oldExtra = parseExtraData(current.extra_data, true);
                const incomingExtra = Object.hasOwn(data, "extra_data") ? parseExtraData(data.extra_data, true) : {};
                const extra = { ...oldExtra, ...incomingExtra };
                const classification = String(extra.xlbv_classification || "").trim().toUpperCase();
                if (classification) {
                    const { validate } = require('../../shared/xlbvMappingCandidate.cjs');
                    const { canonicalXlbvDecimals } = require('../../shared/xlbvDecimalSnapshot.cjs');
                    const next = { ...current, ...data };
                    const canonical = canonicalXlbvDecimals(next);
                    for (const key of ['actual_time', 'standard_output', 'training_percent_snapshot']) {
                        if (Object.prototype.hasOwnProperty.call(data, key)) data[key] = canonical[key];
                        next[key] = canonical[key];
                    }
                    const rawEligible = String(extra.xlbv_eligible_hours ?? "").trim();
                    const mapping = {
                        version: "xlbv-v1", maxReportHours: 12, classification,
                        workerHours: Number(next.actual_time),
                        eligibleHours: classification === "DIRECT" ? (rawEligible === "" ? NaN : Number(rawEligible)) : 0,
                        trainingFactor: Number(next.training_percent_snapshot) / 100,
                        hourlyRate: Number(next.standard_output) || 0,
                        output: Number(next.actual_output) || 0,
                        ok: Number(next.tt_ok) || 0,
                        ng: Number(next.tt_ng) || 0,
                        description: String(extra.xlbv_work_description || "").trim()
                    };
                    if (!validate(mapping, { maxReportHours: mapping.maxReportHours })) {
                        throw Object.assign(new Error('Dữ liệu phân loại XLBV sau chỉnh sửa không hợp lệ'), {
                            status: 422, code: 'INVALID_XLBV_EDIT_MAPPING', isPublic: true
                        });
                    }
                    extra.xlbv_mapping_v1 = mapping;
                    data.extra_data = JSON.stringify(extra);
                } else {
                    throw Object.assign(new Error('Thiếu phân loại XLBV khi chỉnh sửa'), {
                        status: 422, code: 'XLBV_EDIT_CLASSIFICATION_REQUIRED', isPublic: true
                    });
                }
            }
            if (explicitK2) {
                if (!validateK2Hours({...current,...data}).valid) throw Object.assign(new Error('Giờ Kiểm 2 không hợp lệ'),{status:422,isPublic:true});
                if (!machineLinesOwnNg && !hasDefects && Object.prototype.hasOwnProperty.call(data, 'tt_ok')) {
                    const { validProcessQuantity } = require('../../shared/productionMetricPrimitives.cjs');
                    if (!validProcessQuantity(current.tt_ng, 'K2') || !validProcessQuantity(data.tt_ok, 'K2')) {
                        throw Object.assign(new Error('Sản lượng Kiểm 2 đã lưu không hợp lệ'), {status:422,isPublic:true});
                    }
                    data.actual_output = Number(data.tt_ok) + Number(current.tt_ng);
                }
            }
            const nextWorkDate = Object.prototype.hasOwnProperty.call(data, "work_date") ? String(data.work_date || "").slice(0,10) : String(current.work_date || "").slice(0,10);
            // GC manual edits retain the authoritative historical rate when lookup identity is unchanged.
            if (resolvedProcessCode === "GC") {
                const next = (key) => Object.hasOwn(data, key) ? data[key] : current[key];
                const mode = (value) => String(value ?? "").trim().toUpperCase();
                const { gcWorkTypeFromOperationType } = require("../utils/gcMachineWorkType");
                if (mode(current.operation_mode) === "MANUAL" && mode(next("operation_mode")) === "MANUAL"
                    && String(next("product_name") ?? "").trim() === String(current.product_name ?? "").trim()
                    && nextWorkDate === String(current.work_date || "").slice(0, 10)
                    && gcWorkTypeFromOperationType(next("operation_type")) === gcWorkTypeFromOperationType(current.operation_type)) {
                    for (const key of ["standard_output", "standard_version_id", "machine_standard_id"]) {
                        data[key] = current[key];
                    }
                }
            }
            const nextActualTime = Object.prototype.hasOwnProperty.call(data, "actual_time") ? Math.max(0, Number(data.actual_time) || 0) : Math.max(0, Number(current.actual_time) || 0);
            let normalizedMachineLines = null;
            // The controller already resolved the process code from the same report row; only query when a
            // direct caller did not provide it.

            const isParallelMachineProcess = ["GC", "MAI"].includes(String(processRows?.[0]?.process_code || "").trim().toUpperCase());
            if (hasMachineLines) {
                const validateLockedLines = resolvedProcessCode === "GC"
                    ? createMachineLineValidator({ query: (sql, params = []) => query(connection, sql, params) })
                    : validateMachineLines;
                // The controller validated these exact lines moments ago in the same request (options.machineLinesValidated);
                // repeating the master-data reads here only burns Worker subrequests. The locked capacity check below
                // still runs inside the transaction. Direct callers keep the full validation.
                const validation = options.machineLinesValidated === true && !isParallelMachineProcess && Array.isArray(data.machine_lines)
                    ? { valid: true, lines: data.machine_lines, errors: {} }
                    : await validateLockedLines({ processId: current.process_id, machineLines: Array.isArray(data.machine_lines) ? data.machine_lines : [], operationType: data.operation_type || current.operation_type, operationMode: "MACHINE", maxMachines: resolvedProcessCode === "GC" ? null : 4, workDate: nextWorkDate, report: { ...current, ...data }, historicalMachineLines: oldSnapshot?.machine_lines || [], historicalWorkDate: current.work_date });
                if (!validation.valid) { const error = new Error("Thông tin máy hoặc thời gian máy không hợp lệ"); error.status = 422; error.code = "MACHINE_LINES_INVALID"; error.isPublic = true; error.details = validation.errors; throw error; }
                normalizedMachineLines = validation.lines;
                // GC parent rate must be derived from the same authoritative lines
                // that will be persisted, not the earlier unlocked controller result.
                if (resolvedProcessCode === "GC" && normalizedMachineLines.length) {
                    const hours = normalizedMachineLines.reduce((sum, line) => sum + Number(line.machine_time_hours || 0), 0);
                    const maximum = normalizedMachineLines.reduce((sum, line) => sum + Number(line.maximum_output || 0), 0);
                    data.standard_output = hours > 0 ? maximum / hours : 0;
                    data.standard_version_id = null;
                    data.machine_standard_id = null;
                }
                if (String(processRows?.[0]?.process_code || "").trim().toUpperCase() === "MAI") {
                    // Preserve saved historical KH and standard on an unchanged run.
                    const history = Array.isArray(oldSnapshot?.machine_lines) ? oldSnapshot.machine_lines : [];
                    const key = line => String(line.machine_code || "").trim().toUpperCase() + "\u0000" + String(line.product_code || "").trim();
                    const byKey = new Map(history.map(line => [key(line), line]));
                    normalizedMachineLines = normalizedMachineLines.map(line => {
                        const prior = byKey.get(key(line));
                        if (!prior) return line;
                        const num = value => value == null || String(value).trim() === "" ? null : Number(value);
                        const oldRun = num(prior.actual_time_hours);
                        const newRun = num(line.actual_time_hours);
                        const sameGross = Number(prior.machine_time_hours) === Number(line.machine_time_hours);
                        const sameDeduction = Number(prior.deduction_time_hours) === Number(line.deduction_time_hours);
                        const unchanged = sameGross && sameDeduction && oldRun === newRun;
                        const run = unchanged ? oldRun : newRun;
                        const rate = num(prior.standard_output);
                        return { ...line, actual_time_hours: run, maximum_output: unchanged ? prior.maximum_output : (run === null || rate === null ? null : run * rate),
                            earned_standard_hours: Number(prior.standard_output) > 0 ? Number(line.counted_output) / Number(prior.standard_output) : 0,
                            standard_output: prior.standard_output, standard_time_seconds: prior.standard_time_seconds,
                            standard_source: prior.standard_source, product_standard_id: prior.product_standard_id,
                            standard_version_id: prior.standard_version_id, machine_standard_id: prior.machine_standard_id };
                    });
                }
                const nextShift = Object.prototype.hasOwnProperty.call(data, "shift") ? data.shift : current.shift;
                const nextWorkerId = Number(data.worker_id || current.worker_id);
                const previousCodes = Array.isArray(oldSnapshot?.machine_lines)
                    ? oldSnapshot.machine_lines.map(line => String(line?.machine_code || "").trim().toUpperCase()).filter(Boolean).sort()
                    : null;
                const nextCodes = normalizedMachineLines.map(line => String(line?.machine_code || "").trim().toUpperCase()).filter(Boolean).sort();
                const assignmentChanged = !previousCodes
                    || previousCodes.length !== nextCodes.length
                    || previousCodes.some((code, index) => code !== nextCodes[index])
                    || String(current.work_date || "").slice(0, 10) !== nextWorkDate
                    || String(current.shift || "").trim().toUpperCase() !== String(nextShift || "").trim().toUpperCase()
                    || nextWorkerId !== Number(current.worker_id);
                // A note/output-only edit does not create a new machine assignment.
                // Keep historical reports editable without re-checking their legacy sharing state.
                if (assignmentChanged) {
                    await createModel.lockMachineCapacityKeys(current.process_id, nextWorkDate, nextShift, normalizedMachineLines, connection);
                    const lockedCapacity = await validateMachineWorkerCapacityLocked({
                        executor: connection, processCode: processRows[0]?.process_code,
                        processId: current.process_id, machineLines: normalizedMachineLines,
                        workerId: nextWorkerId, workDate: nextWorkDate, shift: nextShift,
                        excludeTempReportId: id
                    });
                    if (!lockedCapacity.valid) {
                        const error = new Error("Máy đã được công nhân khác đăng ký trong cùng ngày/ca. Mỗi máy chỉ được một công nhân sử dụng trong cùng ca.");
                        error.status = 422; error.code = "MACHINE_WORKER_LIMIT_EXCEEDED";
                        error.isPublic = true; error.details = lockedCapacity.errors; throw error;
                    }
                }
                if (gcAccounting.isGcMachine(current) && normalizedMachineLines.length === 1) {
                    const line = normalizedMachineLines[0];
                    data.total_time = line.machine_time_hours;
                    data.actual_time = line.actual_time_hours;
                    data.deduction_time = line.deduction_time_hours;
                }
                data.machine_lines = normalizedMachineLines;
            }
            let dailyHoursMachineLines = normalizedMachineLines;
            if (isParallelMachineProcess && !Array.isArray(dailyHoursMachineLines)) {
                const storedLines = Array.isArray(oldSnapshot?.machine_lines)
                    ? oldSnapshot.machine_lines
                    : await query(connection, `SELECT machine_code, machine_time_hours, deduction_time_hours FROM production_temp_machine_lines WHERE temp_report_id=?`, [id]);
                dailyHoursMachineLines = storedLines.map(line => ({ machine_code: line.machine_code, machine_time_hours: Number(line.machine_time_hours || 0), deduction_time_hours: Number(line.deduction_time_hours || 0) }));
            }
            if (gcAccounting.isGcMachine(current)) {
                // A single machine child does not change independent worker-group hours.
                // Re-admitting a rejected child can bring its group back into the daily total.
                const groupId = gcAccounting.groupId(current);
                if (resubmittingRejected && groupId) {
                    const group = await require("./gcAccountingModel").readWorkerGroup(connection,current.worker_id,groupId,{lock:true});
                    if (group) await require("../services/gcGroupHoursValidator").validateGcGroupHours(connection,{
                        workerId:current.worker_id,requestId:groupId,workDate:nextWorkDate,shift:current.shift,
                        workerTotalHours:group.worker_total_hours,workerDeductionHours:group.worker_deduction_hours
                    });
                }
            } else {
                await checkDailyHours(connection, { workerId: current.worker_id, workDate: nextWorkDate, incomingActualHours: nextActualTime, incomingMachineLines: dailyHoursMachineLines || [], processCode:String(processRows?.[0]?.process_code || '').trim().toUpperCase(), operationMode:String(data.operation_mode ?? current.operation_mode ?? ''), isParallelMachineProcess, excludeTempReportId: id });
            }
            const changes = editableFields.filter(field => Object.prototype.hasOwnProperty.call(data, field)).filter(field => String(current[field] ?? "") !== String(data[field] ?? ""));
            const detailChanged = hasDeductions || hasDefects || hasMachineLines;
            if (changes.length === 0 && !detailChanged) {
                if (ownsTransaction) {
                    const result = await rollback(connection);
                    if (result?.ok === false) throw result.error || new Error("TEMP_REPORT_ROLLBACK_FAILED");
                }
                return { changed: false, report: current };
            }
            if (changes.length > 0) {
                const assignments = changes.map(field => `\`${field}\` = ?`).join(", ");
                await query(connection, `UPDATE production_reports_temp SET ${assignments},updated_by=?,updated_at=NOW() ${resubmittingRejected ? ",status='pending',review_note=NULL,reviewed_by=NULL,approved_at=NULL" : ""} WHERE id=?`, [...changes.map(field => data[field]), changedBy, id]);
            } else {
                await query(connection, `UPDATE production_reports_temp SET updated_by=?,updated_at=NOW() ${resubmittingRejected ? ",status='pending',review_note=NULL,reviewed_by=NULL,approved_at=NULL" : ""} WHERE id=?`, [changedBy, id]);
            }
            if (hasDeductions) {
                // oldSnapshot was read in this transaction under the report row lock; nothing to delete when it was empty.
                if (!(Array.isArray(oldSnapshot?.deductions) && oldSnapshot.deductions.length === 0)) await query(connection, `DELETE FROM production_temp_deductions WHERE temp_report_id=?`, [id]);
                if (normalizedDeductions.length) {
                    const values = normalizedDeductions.map(() => "(?,?,?)").join(",");
                    const params = normalizedDeductions.flatMap((item) => [id, item.deduction_type_id, item.hours]);
                    await query(connection, `INSERT INTO production_temp_deductions (temp_report_id,deduction_type_id,hours) VALUES ${values}`, params);
                }
            }
            if (hasDefects) {
                if (!(Array.isArray(oldSnapshot?.defects) && oldSnapshot.defects.length === 0)) await query(connection, `DELETE FROM production_temp_defects WHERE temp_report_id=?`, [id]);
                if (normalizedDefects.length) {
                    const values = normalizedDefects.map(() => "(?,?,?)").join(",");
                    const params = normalizedDefects.flatMap((item) => [id, item.defect_type_id, item.quantity]);
                    await query(connection, `INSERT INTO production_temp_defects (temp_report_id,defect_type_id,quantity) VALUES ${values}`, params);
                }
            }
            if (hasMachineLines) {
                const nextShift = Object.prototype.hasOwnProperty.call(data, "shift") ? data.shift : current.shift;
                const preserveEventLinks = String(nextWorkDate).slice(0,10) === String(current.work_date).slice(0,10) && String(nextShift || "").trim() === String(current.shift || "").trim();
                await createModel.replaceMachineLines(id, normalizedMachineLines || [], connection, { preserveEventLinks, processId: current.process_id, oldLines: Array.isArray(oldSnapshot?.machine_lines) ? oldSnapshot.machine_lines : undefined });
            }
            // Rows this edit did not touch (or touched from empty to empty) are identical to the "before" snapshot read in
            // this same transaction under the report row lock, so they are not read a second time.
            const unchangedDefects = Array.isArray(oldSnapshot?.defects) && (!hasDefects || (!oldSnapshot.defects.length && !normalizedDefects.length));
            const unchangedDeductions = Array.isArray(oldSnapshot?.deductions) && (!hasDeductions || (!oldSnapshot.deductions.length && !normalizedDeductions.length));
            const newSnapshot = await AuditService.loadTempReportSnapshot(id, connection, {
                defects: unchangedDefects ? oldSnapshot.defects : undefined,
                deductions: unchangedDeductions ? oldSnapshot.deductions : undefined
            });
            const changedFieldsForAudit = [...changes, ...(hasDeductions ? ["deductions"] : []), ...(hasDefects ? ["defects"] : []), ...(hasMachineLines ? ["machine_lines"] : []), ...(resubmittingRejected ? ["status","review_note","reviewed_by"] : [])];
            await query(connection, `INSERT INTO report_edit_logs (report_type,report_id,user_id,old_data,new_data,changed_fields,note) VALUES ('temp',?,?,?,?,?,?)`, [id,changedBy,JSON.stringify(oldSnapshot || null),JSON.stringify(newSnapshot || null),JSON.stringify(changedFieldsForAudit),reason || (resubmittingRejected ? "Công nhân sửa và gửi lại báo cáo" : "Cập nhật báo cáo chờ duyệt")]);
            if (newSnapshot) await AuditService.createReportVersion({ reportType:"temp", reportId:id, snapshot:newSnapshot, returnVersionNo:false, reason:reason || (resubmittingRejected ? "Gửi lại sau khi bị từ chối" : "Cập nhật báo cáo chờ duyệt"), userId:changedBy }, connection);
            await this.logAction({ reportType:"temp",reportId:id,userId:changedBy,action:resubmittingRejected ? "RESUBMIT" : "UPDATE",note:reason || `Đã sửa ${changes.length} trường${detailChanged ? " và chi tiết" : ""}` }, connection);
            await AuditService.logActivity({ userId:changedBy,action:resubmittingRejected ? "TEMP_REPORT_RESUBMITTED" : "TEMP_REPORT_UPDATED",entityType:"temp_report",entityId:id,description:resubmittingRejected ? `Gửi lại báo cáo chờ duyệt #${id} sau khi bị từ chối` : `Cập nhật báo cáo chờ duyệt #${id}`,metadata:{changed_fields:changes,deductions_changed:hasDeductions,defects_changed:hasDefects,machine_lines_changed:hasMachineLines,previous_status:current.status,new_status:resubmittingRejected ? "pending" : current.status,reason:reason || null}},connection);
            if (resubmittingRejected) {
                const reviewers = await query(connection, `SELECT DISTINCT u.id,u.role FROM users u LEFT JOIN manager_processes mp ON mp.manager_id=u.id WHERE u.status='active' AND (u.role='admin' OR (u.role IN ('manager','lead') AND mp.process_id=?))`, [current.process_id]);
                const reviewerGroups = { lead:[], manager:[], admin:[] };
                reviewers.forEach((reviewer) => { if (reviewerGroups[reviewer.role]) reviewerGroups[reviewer.role].push(reviewer.id); });
                const notification = { type:"report_resubmitted",title:"Báo cáo đã được sửa và gửi lại",message:`Báo cáo #${id} đã được công nhân chỉnh sửa sau khi bị từ chối và đang chờ duyệt lại.`,entityType:"temp_report",entityId:id };
                for (const [role,linkUrl] of [["lead","/lead/reports"],["manager","/manager/reports"],["admin","/admin/reports"]]) { const ids=reviewerGroups[role]; if (ids.length) await AuditService.notifyUsers(ids,{...notification,linkUrl},connection); }
            }
            if (ownsTransaction) await commit(connection);
            return { changed:true,fields:changes,details:{deductions:hasDeductions,defects:hasDefects,machine_lines:hasMachineLines} };
        } catch (error) {
            const rolledBack = ownsTransaction ? await rollback(connection) : { ok: true };
            if (rolledBack && rolledBack.ok === false) {
                // COMMIT never ran, so the database discards the open transaction; surface the original error and
                // flag that the explicit ROLLBACK failed (never report it as a clean rollback).
                error.rollbackFailed = true;
                console.error("[KTC] ROLLBACK failed after temp-report edit error", { reportId: id, original: error?.code || error?.message, rollback: rolledBack.error?.code || rolledBack.error?.message });
            }
            throw error;
        }
        finally { if (ownsTransaction) connection.release(); }
    }
    ,_getWorkerEditWindowStart: getWorkerEditWindowStart,
    _checkDailyHours: checkDailyHours,
    _WORKER_EDIT_WINDOW_MS: WORKER_EDIT_WINDOW_MS
};
