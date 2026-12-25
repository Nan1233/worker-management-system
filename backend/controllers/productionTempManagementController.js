const { shortageHours, FIELD } = require('../../shared/inspectionK2Workbook.cjs');
const { parseExtraData: parseK2Extra } = require('../../shared/productionMetricPrimitives.cjs');
const { assertReviewProcessesScope } = require("../services/productionTempReviewScopeService");
const { omitUnsentCollections, preserveStoredMachineData } = require("../utils/editPayload");
const { managerListCache, MANAGER_LIST_TTL_MS, invalidateManagerReportLists } = require("../services/managerReportListCache");
const ProductionTemp = require("../models/productionTempModel");
const ReviewService = require("../services/productionTempReviewService");
const { publicMessage } = require("../utils/httpError");
const { hasPermission } = require("../services/permissionService");
const { assertProcessesScope } = require("../services/processAuthorizationService");
const { validateMachineLines } = require("../services/machineLineValidationService");
const { validateFactoryMachineRules } = require("../services/factoryMachineRuleService");
const { getProcessMachinePolicy } = require("../services/processMachinePolicy");
const { validateProcessExtraData } = require("../services/processExtraDataValidationService");
const { envEnabled } = require("../utils/featureFlags");
const {
    toPositiveInteger,
    validateWorkerWorkDate,
    normalizeReviewTargets,
    requestMeta,
    machineModeError,
    sendValidationError,
} = require("./productionTempControllerUtils");
const { validateMasterData } = require("../services/reportBusinessValidationService");
const { gcWorkTypeFromOperationType, gcWorkTypeLabel } = require("../utils/gcMachineWorkType");
const { validateProductionReport } = require("../utils/reportValidation");
const { calculateProductionOutput } = require("../../shared/productionOutput.cjs");
const {
    normalizePagination,
    normalizeSearch,
    assertReviewBatchSize
} = require("../services/managerReportPaginationService");

exports.getPendingReports = async (req, res) => {
    try {
        const userId = toPositiveInteger(req.user?.id);
        if (!userId) return res.status(401).json({ success: false, message: "Thông tin đăng nhập không hợp lệ" });

        const filters = {
            date: req.query.date || null,
            date_from: req.query.date_from || null,
            date_to: req.query.date_to || null,
            shift: req.query.shift || null,
            process_id: toPositiveInteger(req.query.process_id),
            process_name: req.query.process_name?.trim() || null,
            search: normalizeSearch(req.query.search),
            include_meta: req.query.include_meta !== "0",
            pagination: normalizePagination(req.query)
        };
        const cacheKey = `manager:pending:${req.user?.role}:${userId}:${JSON.stringify(filters)}`;
        let data = managerListCache.get(cacheKey);
        if (data === undefined) {
            data = await ProductionTemp.getPending(userId, filters, req.user?.role === "admin");
            managerListCache.set(cacheKey, data, MANAGER_LIST_TTL_MS);
        }
        return res.status(200).json({
            success: true,
            data: data.items,
            pagination: data.pagination,
            processes: data.processes,
            previous_count: data.previous_count
        });
    } catch (error) {
        console.error("GET PENDING REPORTS ERROR:", error);
        return res.status(error.status || 500).json({ success: false, code: error.code || undefined, message: publicMessage(error, "Không thể lấy báo cáo chờ duyệt") });
    }
};

exports.getApprovedReports = async (req, res) => {
    try {
        const userId = toPositiveInteger(req.user?.id);
        if (!userId) return res.status(401).json({ success: false, message: "Thông tin đăng nhập không hợp lệ" });

        const filters = {
            date: req.query.date || null,
            date_from: req.query.date_from || null,
            date_to: req.query.date_to || null,
            shift: req.query.shift || null,
            process_id: toPositiveInteger(req.query.process_id),
            process_name: req.query.process_name?.trim() || null,
            search: normalizeSearch(req.query.search),
            pagination: normalizePagination(req.query)
        };
        const cacheKey = `manager:approved:${req.user?.role}:${userId}:${JSON.stringify(filters)}`;
        let data = managerListCache.get(cacheKey);
        if (data === undefined) {
            data = await ProductionTemp.getApproved(userId, filters, req.user?.role === "admin");
            managerListCache.set(cacheKey, data, MANAGER_LIST_TTL_MS);
        }
        return res.status(200).json({
            success: true,
            data: data.items,
            pagination: data.pagination,
            processes: data.processes
        });
    } catch (error) {
        console.error("GET APPROVED REPORTS ERROR:", error);
        return res.status(error.status || 500).json({ success: false, code: error.code || undefined, message: publicMessage(error, "Không thể lấy báo cáo đã duyệt") });
    }
};

exports.getTempDates = async (req, res) => {
    try {
        const userId = toPositiveInteger(req.user?.id);
        const data = await ProductionTemp.getDates(req.user?.role === "admin" ? null : userId);
        return res.status(200).json({ success: true, data });
    } catch (error) {
        console.error("GET TEMP DATES ERROR:", error);
        return res.status(500).json({ success: false, message: publicMessage(error, "Không thể lấy danh sách ngày") });
    }
};

exports.getTempReportsByDate = async (req, res) => {
    try {
        if (!req.query.date) return res.status(400).json({ success: false, message: "Thiếu ngày cần xem" });
        const data = await ProductionTemp.getByDate(req.query.date, req.user?.role === "admin" ? null : toPositiveInteger(req.user?.id));
        return res.status(200).json({ success: true, data });
    } catch (error) {
        console.error("GET TEMP REPORTS BY DATE ERROR:", error);
        return res.status(500).json({ success: false, message: publicMessage(error, "Không thể lấy báo cáo theo ngày") });
    }
};

exports.getTempReportDetail = async (req, res) => {
    try {
        const reportId = toPositiveInteger(req.params.id);
        if (!reportId) return res.status(400).json({ success: false, message: "ID báo cáo không hợp lệ" });

        const data = await ProductionTemp.getDetail(reportId);
        if (!data) return res.status(404).json({ success: false, message: "Không tìm thấy báo cáo" });

        if (req.user?.role === "worker" && Number(data.worker_id) !== Number(req.user?.worker_id)) {
            return res.status(403).json({ success: false, message: "Bạn không có quyền xem báo cáo này" });
        }

        if (req.user?.role !== "worker") {
            const canManage = await ProductionTemp.canManageReport(reportId, req.user.id, req.user?.role === "admin");
            if (!canManage && req.user?.role !== "admin") {
                return res.status(403).json({ success: false, message: "Báo cáo ngoài phạm vi phụ trách" });
            }
        }

        await ProductionTemp.logAction({
            reportType: "temp",
            reportId,
            userId: req.user.id,
            action: "VIEW",
            note: "Xem chi tiết báo cáo",
            ...requestMeta(req)
        });

        return res.status(200).json({ success: true, data });
    } catch (error) {
        console.error("GET TEMP REPORT DETAIL ERROR:", error);
        return res.status(500).json({ success: false, message: publicMessage(error, "Không thể lấy chi tiết báo cáo") });
    }
};

exports.approveSelectedReports = async (req, res) => {
    try {
        const targets = normalizeReviewTargets(req.body);
        assertReviewBatchSize(targets);
        const ids = targets.map((item) => item.id);
        if (ids.length === 0) return res.status(400).json({ success: false, message: "Vui lòng chọn ít nhất một báo cáo" });
        const reviewerId = toPositiveInteger(req.user?.id);
        if (!(await hasPermission(req.user, "REPORT_APPROVE"))) {
            return res.status(403).json({ success:false, code:"PERMISSION_DENIED", message:"Bạn không có quyền duyệt hoặc từ chối báo cáo" });
        }
        await assertReviewProcessesScope(req.user, ids, "REPORT_APPROVE");
        if (!reviewerId) return res.status(401).json({ success: false, message: "Thông tin người duyệt không hợp lệ" });

        const result = await ReviewService.approveSelected(targets, reviewerId, req.user?.role === "admin");
        invalidateManagerReportLists();

        // Desktop owns workbook generation. Do not enqueue server-side Excel jobs
        // unless a legacy feature has been explicitly enabled.
        const googleSyncEnabled = envEnabled('ENABLE_GOOGLE_SHEET_SYNC');
        const serverExcelEnabled = envEnabled('ENABLE_SERVER_HEAVY_EXCEL') && envEnabled('ENABLE_EXCEL_EXPORT_WORKER');
        let syncQueued = false;

        if (googleSyncEnabled || serverExcelEnabled) {
            try {
                const SyncJobService = require('../services/syncJobService');
                await SyncJobService.enqueueForApprovedDates(result.dates);
                syncQueued = true;

                if (envEnabled('INLINE_SYNC_TRIGGER')) {
                    setImmediate(() => {
                        SyncJobService.processReadyJobs(1).catch((inlineError) => {
                            console.error('INLINE SYNC PROCESS ERROR:', inlineError);
                        });
                    });
                }
            } catch (queueError) {
                console.error('CREATE SYNC JOB ERROR:', queueError);
            }
        }

        return res.status(200).json({
            success: true,
            warning: false,
            message: syncQueued
                ? 'Duyệt thành công; tác vụ đồng bộ tùy chọn đã được xếp hàng'
                : 'Duyệt thành công; Excel sẽ được cập nhật từ ứng dụng Desktop',
            sync_queued: syncQueued,
            data: result
        });
    } catch (error) {
        // requestId ties this line to the http access log and to the X-Request-Id the browser saw; errno/sqlState
        // identify masked database failures (the client only gets a generic message in production).
        console.error(`APPROVE SELECTED REPORTS ERROR: requestId=${req.requestId || ""} status=${error.status || 400} code=${error.code || ""} errno=${error.errno || ""} sqlState=${error.sqlState || ""}`, error);
        if (error?.isSubrequestLimit || /too many subrequests/i.test(String(error?.message || ""))) {
            // Platform limit of the Worker invocation, not a business or data error: nothing was approved
            // (the transaction could not finish), so say so and let the user retry instead of a misleading 400.
            return res.status(503).json({
                success: false,
                code: "WORKER_SUBREQUEST_LIMIT",
                message: "Hệ thống đang quá tải khi xử lý báo cáo này. Chưa có báo cáo nào được duyệt, vui lòng thử lại; nếu lỗi lặp lại hãy báo quản trị viên.",
                requestId: req.requestId || undefined,
            });
        }
        return res.status(error.status || 400).json({ success: false, code: error.code || undefined, message: publicMessage(error, "Không thể duyệt báo cáo"), requestId: req.requestId || undefined });
    }
};

exports.rejectSelectedReports = async (req, res) => {
    try {
        const targets = normalizeReviewTargets(req.body);
        assertReviewBatchSize(targets);
        const ids = targets.map((item) => item.id);
        const reviewerId = toPositiveInteger(req.user?.id);
        const reason = String(req.body?.reason || "").trim();
        if (!(await hasPermission(req.user, "REPORT_APPROVE"))) {
            return res.status(403).json({ success:false, code:"PERMISSION_DENIED", message:"Bạn không có quyền duyệt hoặc từ chối báo cáo" });
        }
        await assertReviewProcessesScope(req.user, ids, "REPORT_REJECT");

        if (ids.length === 0) return res.status(400).json({ success: false, message: "Vui lòng chọn ít nhất một báo cáo" });
        if (!reviewerId) return res.status(401).json({ success: false, message: "Thông tin người xử lý không hợp lệ" });
        if (!reason) return res.status(400).json({ success: false, message: "Vui lòng nhập lý do từ chối" });

        const result = await ReviewService.rejectSelected(targets, reviewerId, reason, req.user?.role === "admin");
        invalidateManagerReportLists();
        return res.status(200).json({ success: true, message: "Đã từ chối báo cáo", data: result });
    } catch (error) {
        console.error(`REJECT SELECTED REPORTS ERROR: requestId=${req.requestId || ""} status=${error.status || 400} code=${error.code || ""} errno=${error.errno || ""}`, error);
        return res.status(error.status || 400).json({ success: false, code: error.code || undefined, message: publicMessage(error, "Không thể từ chối báo cáo"), requestId: req.requestId || undefined });
    }
};

exports.updateTempReport = async (req, res) => {
    try {
        const reportId = toPositiveInteger(req.params.id);
        const changedBy = toPositiveInteger(req.user?.id);
        if (!reportId) return res.status(400).json({ success: false, message: "ID báo cáo không hợp lệ" });

        // The payload below takes `defects`/`deductions` from the request body when it sends both arrays, so the two
        // child lists are not read in that case.
        const current = await ProductionTemp.getDetail(reportId, { skipChildRows: Array.isArray(req.body?.defects) && Array.isArray(req.body?.deductions) });
        if (!current) return res.status(404).json({ success: false, message: "Không tìm thấy báo cáo" });

        const requiredPermission = String(req.user?.role || "").toLowerCase() === "worker"
            ? "WORKER_ENTRY"
            : "REPORT_PENDING_EDIT";
        if (!(await hasPermission(req.user, requiredPermission))) {
            return res.status(403).json({ success:false, code:"PERMISSION_DENIED", message:"Bạn không có quyền sửa báo cáo chờ duyệt" });
        }
        if (String(req.user?.role || "").toLowerCase() === "worker") {
            if (Number(current.worker_id) !== Number(req.user?.worker_id)) {
                return res.status(403).json({ success:false, code:"WORKER_OWNERSHIP_FORBIDDEN", message:"Bạn không có quyền sửa báo cáo của công nhân khác" });
            }
        } else {
            await assertProcessesScope(req.user, [current.process_id], { action:"REPORT_PENDING_EDIT" });
        }

        const payload = { ...current, ...(req.body || {}), defects: req.body?.defects ?? current.defects, deductions: req.body?.deductions ?? current.deductions };
        const hasExtraDataUpdate = Object.prototype.hasOwnProperty.call(req.body || {}, "extra_data");
        if (Number(current.process_id) === 5 && hasExtraDataUpdate) {
            const oldF = shortageHours(current.extra_data), nextF = shortageHours(payload.extra_data);
            if (!oldF.valid || !nextF.valid) return sendValidationError(res, "Metadata Kiểm 2 không hợp lệ", {extra_data:"INVALID_K2_EXTRA_DATA"});
            if (oldF.present || nextF.present) payload.extra_data = {...parseK2Extra(current.extra_data,true),...parseK2Extra(payload.extra_data,true),[FIELD]:nextF.present?nextF.value:oldF.value};
        }
        if (hasExtraDataUpdate) {
            const extraDataValidation = await validateProcessExtraData({
                processCode: current.process_code || getProcessMachinePolicy(current.process_id).code,
                extraData: payload.extra_data
            });
            if (!extraDataValidation.valid) {
                return sendValidationError(res, "Thông tin riêng công đoạn không hợp lệ", extraDataValidation.errors);
            }
            payload.extra_data = extraDataValidation.extraData;
        }

        if (req.user?.role === "worker") {
            const workDateError = validateWorkerWorkDate(payload.work_date);
            if (workDateError) {
                return res.status(422).json({ success: false, message: workDateError });
            }
        }

        const validation = validateProductionReport(payload, { enforceBackDate: false });
        // Existing MAI machine reports retain their authoritative worker standard.
        // Do not reject an unchanged historical missing/zero standard merely because
        // the generic create validator requires a positive standard.
        if (getProcessMachinePolicy(current.process_id).code === "MAI" && String(current.operation_mode || "").toUpperCase() === "MACHINE" && String(payload.operation_mode || "").toUpperCase() === "MACHINE" && (current.standard_output == null || Number(current.standard_output) === 0) && (payload.standard_output == null || (String(payload.standard_output).trim() !== "" && Number(payload.standard_output) === 0))) {
            delete validation.errors.standard_output;
            validation.normalized.standard_output = current.standard_output;
            validation.valid = Object.keys(validation.errors).length === 0;
        }
        // Only the existing GC LONG special-work exception may retain a zero/null
        // historical rate here; ordinary missing standards remain blocked.
        const gcSpecialCode = String(current.product_name || "").trim().toUpperCase();
        const gcSpecialHistorical = getProcessMachinePolicy(current.process_id).code === "GC"
            && ["XUATNHAP", "KTCD", "TAIPP"].includes(gcSpecialCode)
            && String(current.operation_mode || "").trim().toUpperCase() === "MANUAL"
            && String(payload.operation_mode || "").trim().toUpperCase() === "MANUAL"
            && !String(payload.machine_no || "").trim()
            && String(payload.product_name || "").trim().toUpperCase() === gcSpecialCode
            && String(current.work_date || "").slice(0,10) === String(payload.work_date || "").slice(0,10)
            && gcWorkTypeFromOperationType(current.operation_type) === gcWorkTypeLabel("LONG")
            && gcWorkTypeFromOperationType(payload.operation_type) === gcWorkTypeLabel("LONG")
            && (current.standard_output == null || Number(current.standard_output) === 0)
            && (payload.standard_output == null || Number(payload.standard_output) === 0);
        if (gcSpecialHistorical) {
            delete validation.errors.standard_output;
            validation.normalized.standard_output = current.standard_output;
            validation.valid = Object.keys(validation.errors).length === 0;
        }
        if (!validation.valid) return sendValidationError(res, "Dữ liệu báo cáo không hợp lệ", validation.errors);
        const operationType = String(req.body?.operation_type || payload?.operation_type || "").trim().toUpperCase() || null;
        const operationMode = String(req.body?.operation_mode || req.body?.execution_method || payload?.operation_mode || "").trim().toUpperCase() || null;
        const machinePolicy = getProcessMachinePolicy(current.process_id);
        const rawMachineLines = operationMode === "MANUAL"
            ? []
            : Array.isArray(req.body?.machine_lines)
                ? req.body.machine_lines
                : current.machine_lines || [];
        const normalizedMachineNo = String(validation.normalized.machine_no || payload?.machine_no || "").trim();

        const modeError = machineModeError({ machinePolicy, operationMode, rawMachineLines, normalizedMachineNo });
        if (modeError) return sendValidationError(res, modeError.message, modeError.errors);

        const machineValidation = await validateMachineLines({
            processId: current.process_id,
            machineLines: rawMachineLines,
            operationType,
            operationMode: operationMode || (rawMachineLines.length ? "MACHINE" : "MANUAL"),
            maxMachines: machinePolicy.code === "GC" ? null : (machinePolicy.maxMachines || 4),
            workDate: payload.work_date,
            report: { ...current, ...payload, ...validation.normalized },
            historicalMachineLines: ["GC", "MAI"].includes(machinePolicy.code) ? (current.machine_lines || []) : [],
            historicalWorkDate: current.work_date
        });
        if (!machineValidation.valid) {
            return sendValidationError(res, "Thông tin máy hoặc thời gian máy không hợp lệ", machineValidation.errors);
        }
        const editFactoryRules = await validateFactoryMachineRules({
            processCode: machinePolicy.code,
            processId: current.process_id,
            machineLines: machineValidation.lines.length
                ? machineValidation.lines
                : (normalizedMachineNo ? [{ machine_code: normalizedMachineNo }] : [])
        });
        if (!editFactoryRules.valid) {
            return sendValidationError(res, "Cách sử dụng máy không đúng quy tắc thực tế tại xưởng", editFactoryRules.errors);
        }
        // Capacity is checked again under the transaction's worker/machine locks by updateReport().
        // Do not issue an unlocked preflight query here: it is both racy (another request can claim the
        // machine immediately after this check) and duplicates the authoritative locked check.
        const firstLine = machineValidation.lines[0] || null;
        // validateMachineLines already proved, for the first line, the same facts validateMasterData re-derives with
        // 7 more queries (machine in process, product + standard on the work date, GC work type). That re-check is only
        // redundant when no explicit Cắt/Lồng choice could contradict the machine's own type; a differing explicit
        // choice must still reach the resolver so GC_WORK_TYPE_MISMATCH is raised exactly as before.
        const explicitGcWorkType = machinePolicy.code === "GC" ? gcWorkTypeFromOperationType(operationType) : null;
        const validatedMachineType = machineValidation.firstMachine ? gcWorkTypeLabel(machineValidation.firstMachine.gc_work_type) : null;
        const reuseValidatedMachine = firstLine && machineValidation.firstMachine
            && !["CVK"].includes(machinePolicy.code) && ![30002, 60006].includes(Number(current.process_id))
            && (!explicitGcWorkType || (validatedMachineType && explicitGcWorkType === validatedMachineType))
            ? { machineCode: firstLine.machine_code, productCode: firstLine.product_code }
            : null;
        const master = await validateMasterData({
            workerId: current.worker_id,
            processId: current.process_id,
            machineNo: firstLine?.machine_code || validation.normalized.machine_no,
            productName: firstLine?.product_code || validation.normalized.product_name,
            defects: validation.normalized.defects,
            deductions: validation.normalized.deductions,
            ttOk: operationMode === "MANUAL" ? validation.normalized.tt_ok : undefined,
            actualOutput: operationMode === "MANUAL" ? validation.normalized.actual_output : undefined,
            allowEmptyMachine: operationMode === "MANUAL" || machinePolicy.mode === "MANUAL_ONLY" || (["MAI", "DO"].includes(machinePolicy.code) && rawMachineLines.length === 0 && !normalizedMachineNo),
            operationType: validation.normalized.operation_type ?? payload.operation_type,
            workDate: payload.work_date,
            reuseValidatedMachine,
            operationMode,
            historicalManualReport: machinePolicy.code === "GC" ? current : null,
            knownProcessCode: current.process_code || null,
            // Existing manager-scoped reports remain editable even if the worker's assignment
            // changed after submission; report ownership and manager process scope were checked above.
            skipWorkerProcessAssignment: String(req.user?.role || "").toLowerCase() !== "worker"
        });
        if (!master.valid) return res.status(422).json({ success: false, message: "Dữ liệu danh mục không hợp lệ", errors: master.errors });

        const hasMachineLines = machineValidation.lines.length > 0;
        // MAI machine capacity belongs to per-run snapshots, not the worker hourly standard.
        // The parent must retain its saved worker standard rather than averaging physical capacity.
        const totalMachineHours = Number(machineValidation.totals?.totalMachineHours || 0);
        const manualOutput = hasMachineLines ? null : calculateProductionOutput({
            ok: validation.normalized.tt_ok,
            defects: master.authoritativeDefects
        });
        const normalizedUpdate = {
            ...validation.normalized,
            operation_mode: (hasMachineLines || (operationMode === "MACHINE" && master.machineCode)) ? "MACHINE" : "MANUAL",
            machine_no: hasMachineLines
                ? machineValidation.lines.map((line) => line.machine_code).join(", ")
                : (operationMode === "MACHINE" ? master.machineCode : null),
            product_name: hasMachineLines
                ? [...new Set(machineValidation.lines.map((line) => line.product_code))].join(", ")
                : master.productCode,
            standard_output: hasMachineLines && machinePolicy.code === "MAI"
                ? current.standard_output
                : hasMachineLines
                ? (totalMachineHours > 0
                    ? Number(machineValidation.totals?.totalMaximum || 0) / totalMachineHours
                    : 0)
                : master.standardOutput,
            actual_output: hasMachineLines
                ? Number(machineValidation.totals?.totalCounted || 0)
                : Number(manualOutput.actualOutput),
            tt_ok: hasMachineLines
                ? Number(machineValidation.totals?.totalOk || 0)
                : validation.normalized.tt_ok,
            tt_ng: hasMachineLines
                ? Number(machineValidation.totals?.totalNg || 0)
                : validation.normalized.tt_ng,
            standard_version_id: hasMachineLines ? null : master.standardVersionId,
            machine_standard_id: hasMachineLines ? null : master.machineStandardId,
            machine_lines: machineValidation.lines,
            ...(hasExtraDataUpdate ? { extra_data: payload.extra_data } : {})
        };

        const result = await ProductionTemp.updateReport(
            reportId,
            omitUnsentCollections(req.body, preserveStoredMachineData(req.body, normalizedUpdate)),
            changedBy,
            req.body?.reason || null,
            {
                isAdmin: req.user?.role === "admin",
                workerId: req.user?.role === "worker" ? req.user?.worker_id : null,
                expectedUpdatedAt: req.body?.expected_updated_at || null,
                // Same-request facts that spare the model repeated master-data reads (Worker subrequest budget).
                processCode: current.process_code || undefined,
                machineLinesValidated: true,
                ...(req.transactionConnection ? { connection: req.transactionConnection } : {})
            }
        );

        return res.status(200).json({
            success: true,
            message: result.changed ? "Cập nhật báo cáo thành công" : "Không có dữ liệu thay đổi",
            data: result
        });
    } catch (error) {
        console.error("UPDATE TEMP REPORT ERROR:", error);
        if (/too many subrequests/i.test(String(error?.message || ""))) {
            // Cloudflare Worker budget exhausted mid-request. Normally COMMIT never ran (the open transaction is
            // discarded), but if the limit hit at COMMIT the outcome is unknown, so the message asks for a reload
            // (the optimistic version check then prevents a duplicate write) and is not presented as a validation error.
            return res.status(503).json({ success: false, code: "DB_SUBREQUEST_LIMIT_EXCEEDED", message: "Hệ thống đang quá tải truy vấn nên chưa xác nhận được việc lưu thay đổi. Vui lòng tải lại báo cáo để kiểm tra rồi thử lại." });
        }
        return res.status(error.status || 400).json({ success: false, code: error.code || undefined, message: publicMessage(error, "Không thể cập nhật báo cáo") });
    }
};

exports.getReportActionLogs = async (req, res) => {
    try {
        const reportId = toPositiveInteger(req.params.id);
        if (!reportId) return res.status(400).json({ success: false, message: "ID báo cáo không hợp lệ" });

        const report = await ProductionTemp.getDetail(reportId);
        if (!report) return res.status(404).json({ success: false, message: "Không tìm thấy báo cáo" });

        if (req.user?.role === "worker" && Number(report.worker_id) !== Number(req.user?.worker_id)) {
            return res.status(403).json({ success: false, message: "Bạn không có quyền xem lịch sử báo cáo này" });
        }

        if (req.user?.role !== "worker" && req.user?.role !== "admin") {
            const canManage = await ProductionTemp.canManageReport(reportId, req.user.id, req.user?.role === "admin");
            if (!canManage) return res.status(403).json({ success: false, message: "Báo cáo ngoài phạm vi phụ trách" });
        }

        const data = await ProductionTemp.getActionLogs(reportId, "temp");
        return res.status(200).json({ success: true, data });
    } catch (error) {
        console.error("GET REPORT ACTION LOGS ERROR:", error);
        return res.status(500).json({ success: false, message: publicMessage(error, "Không thể lấy lịch sử thao tác") });
    }
};
