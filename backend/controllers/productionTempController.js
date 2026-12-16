const { invalidateDashboardCache } = require('../services/dashboardSummaryCache');
const profile = require('../utils/submitProfiler');
const { findExistingCvkReport } = require("../models/productionCvkLookupModel");
const workerController = require("./productionTempWorkerController");
const managementController = require("./productionTempManagementController");
const { getManualOutputCeilingViolation } = require("../services/manualOutputCeilingService");
const { rejectSelectedTempReports } = require("../services/rejectSelectedTempReportsService");
const { normalizeReviewTargets } = require("./productionTempControllerUtils");
const { assertReviewBatchSize } = require("../utils/reviewBatchPolicy");
const { publicMessage } = require("../utils/httpError");
const { databaseErrorLogFields } = require("../utils/databaseErrorLogFields");
const { invalidateManagerReportLists } = require("../services/managerReportListCache");
const { issueDuplicateConfirmation } = require("../services/duplicateConfirmationService");
const { buildLogicalDuplicateKey } = require("../services/logicalDuplicateReportService");

const finiteNumber = (value) => {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
};

// Keep HTTP request parsing here; the model owns the CVK database lookup.
const findExistingCvkReportForRequest = (req) => findExistingCvkReport({
    workerId: Number(req.user?.worker_id),
    workDate: String(req.body?.work_date || "").slice(0, 10),
    shift: String(req.body?.shift || "").trim(),
    workType: String(req.body?.extra_data?.work_type || req.body?.work_type || "").trim(),
});

const validateManualOutputCeiling = async (req, res) => {
    const violation = await getManualOutputCeilingViolation(req.body || {}, {
        onResolvedStandard(snapshot) { req._manual_output_standard_snapshot = snapshot; }
    });
    if (!violation) return true;
    res.status(422).json(violation);
    return false;
};

const getDuplicateConfirmationContext = (req, existingReport) => {
    const existingKey = String(existingReport?.logical_duplicate_key || "").trim();
    if (/^[a-f0-9]{64}$/i.test(existingKey)) return existingKey;

    const body = req.body || {};
    const machineLines = Array.isArray(body.machine_lines)
        ? body.machine_lines
        : Array.isArray(body.machines)
            ? body.machines.map((item) => ({
                machine_code: item?.machine_code,
                product_code: item?.product_code || item?.product_name,
            }))
            : [];

    return buildLogicalDuplicateKey({
        workerId: Number(req.user?.worker_id),
        processId: Number(body.process_id),
        processCode: body.process_code || body.extra_data?.process_code,
        workDate: body.work_date,
        shift: body.shift,
        operationMode: body.operation_mode || body.execution_method,
        machineNo: body.machine_no,
        productName: body.product_name,
        machineLines,
        workType: body.work_type || body.extra_data?.work_type,
    });
};

const attachDuplicateConfirmation = (req, error) => {
    const existing = error?.existing_report || error?.details;
    if (!existing || !Number(existing.id)) return error;

    const reportType = String(existing.report_type || error?.report_type || "temp").toLowerCase() === "approved"
        ? "approved"
        : "temp";
    const logicalDuplicateKey = getDuplicateConfirmationContext(req, existing);
    const token = issueDuplicateConfirmation({
        workerId: Number(req.user?.worker_id),
        logicalDuplicateKey,
        existingReportId: Number(existing.id),
        existingReportType: reportType,
    });

    error.duplicate_confirmation_token = token;
    error.report_type = reportType;
    error.existing_report = existing;
    return error;
};

const createTempReport = async (req, res, next) => {
    try {
        if (!Number.isSafeInteger(Number(req.user?.worker_id)) || Number(req.user.worker_id)<=0) return res.status(403).json({success:false,code:'WORKER_OWNERSHIP_FORBIDDEN',message:'Không xác định được công nhân đăng nhập'});
        const processId = finiteNumber(req.body?.process_id);
        const processCode = String(req.body?.process_code || req.body?.extra_data?.process_code || "").trim().toUpperCase();
        if (processId === 60006 || processCode === "CVK") {
            const existing = await findExistingCvkReportForRequest(req);
            if (existing) {
                return res.status(200).json({
                    success: true,
                    duplicate: true,
                    duplicate_reason: "logical_duplicate",
                    message: "Báo cáo đã tồn tại, tiếp tục sử dụng báo cáo hiện có.",
                    data: { id: Number(existing.id), ...existing },
                });
            }
        }
        if (!(await profile.measure('business_validation', () => validateManualOutputCeiling(req, res)))) return false;
        return await workerController.createTempReport(req, res, next);
    } catch (error) {
        if (String(error?.code || "") === "DUPLICATE_CONFIRMATION_REQUIRED") {
            try {
                const enriched = attachDuplicateConfirmation(req, error);
                return res.status(409).json({
                    success: false,
                    code: "DUPLICATE_CONFIRMATION_REQUIRED",
                    message: enriched.message || "Báo cáo trùng với báo cáo đã tồn tại trong cùng ngày/ca",
                    duplicate_confirmation_token: enriched.duplicate_confirmation_token,
                    report_type: enriched.report_type,
                    existing_report: enriched.existing_report,
                    data: {
                        id: Number(enriched.existing_report?.id || 0),
                        report_id: Number(enriched.existing_report?.id || 0),
                        report_type: enriched.report_type,
                        duplicate_confirmation_token: enriched.duplicate_confirmation_token,
                        created_at: enriched.existing_report?.created_at || null,
                        updated_at: enriched.existing_report?.updated_at || null,
                    },
                });
            } catch (tokenError) {
                console.error("DUPLICATE CONFIRMATION TOKEN ERROR:", tokenError);
            }
        }
        console.error("OUTPUT CEILING VALIDATION ERROR:", databaseErrorLogFields(error));
        const status = Number(error?.status) || 500;
        return res.status(status).json({ success: false, code: status >= 500 ? "OUTPUT_CEILING_VALIDATION_FAILED" : (error.code || "OUTPUT_CEILING_VALIDATION_FAILED"), message: status >= 500 ? "Không thể kiểm tra giới hạn sản lượng" : publicMessage(error, "Không thể kiểm tra giới hạn sản lượng") });
    }
};

const rejectSelectedReports = async (req, res) => {
    try {
        const targets = normalizeReviewTargets(req.body);
        assertReviewBatchSize(targets);
        const ids = targets.map(item => item.id);
        const reviewerId = Number(req.user?.id);
        const isAdmin = String(req.user?.role || "").toLowerCase() === "admin";
        const reason = String(req.body?.reason || "").trim();
        if (!ids.length) return res.status(400).json({ success: false, code: "INVALID_REJECT_SELECTION", message: "Vui lòng chọn ít nhất một báo cáo" });
        if (!Number.isInteger(reviewerId) || reviewerId <= 0) return res.status(401).json({ success: false, code: "INVALID_REVIEWER", message: "Thông tin người xử lý không hợp lệ" });
        if (!reason) return res.status(400).json({ success: false, code: "REJECT_REASON_REQUIRED", message: "Vui lòng nhập lý do từ chối" });
        const result = await rejectSelectedTempReports(targets, reviewerId, reason, isAdmin);
        if (result.count > 0) invalidateDashboardCache();
        invalidateManagerReportLists();
        return res.status(200).json({ success: true, message: result.count > 0 ? "Đã từ chối báo cáo" : "Không có báo cáo nào còn đủ điều kiện để từ chối", data: result });
    } catch (error) {
        console.error("REJECT SELECTED REPORTS ERROR:", databaseErrorLogFields(error));
        const status = Number(error?.status) || 500;
        return res.status(status).json({ success: false, code: status >= 500 ? "REJECT_SELECTED_FAILED" : (error?.code || "REJECT_SELECTED_FAILED"), message: status >= 500 ? "Không thể từ chối báo cáo" : publicMessage(error, "Không thể từ chối báo cáo"), details: status < 500 && error?.isPublic ? error.details : undefined });
    }
};

module.exports = { ...workerController, ...managementController, createTempReport, rejectSelectedReports, validateManualOutputCeiling };
