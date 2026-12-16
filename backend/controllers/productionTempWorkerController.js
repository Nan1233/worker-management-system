const { invalidateManagerReportLists } = require('../services/managerReportListCache');
const { invalidateDashboardCache } = require('../services/dashboardSummaryCache');
const profile = require('../utils/submitProfiler');
const ProductionTemp = require("../models/productionTempModel");
const submissionService = require("../services/productionTempSubmissionService");
const { publicMessage } = require("../utils/httpError");
const { validateMachineLines } = require("../services/machineLineValidationService");
const { getProcessMachinePolicy } = require("../services/processMachinePolicy");
const { validateProcessExtraData } = require("../services/processExtraDataValidationService");
const { validateFactoryMachineRules } = require("../services/factoryMachineRuleService");
const {
    toPositiveInteger,
    normalizeOperationType,
    normalizeOperationMode,
    validateWorkerWorkDate,
    requestMeta,
    machineModeError,
    sendValidationError,
} = require("./productionTempControllerUtils");
const { validateMasterData } = require("../services/reportBusinessValidationService");
const { validateProductionReport, isImplicitGcNonProductWork } = require("../utils/reportValidation");
const { queuePostCreateSideEffects } = require("../services/productionReportSideEffectsService");
const { issueDuplicateConfirmation } = require("../services/duplicateConfirmationService");
const { buildProductionTempReportPayload } = require("../services/productionTempReportPayloadService");

exports.checkSimilarReport = async (req, res) => {
    try {
        const workerId = toPositiveInteger(req.user?.worker_id);
        const processId = toPositiveInteger(req.body?.process_id);
        const workDate = String(req.body?.work_date || "").trim();
        const shift = String(req.body?.shift || "").trim();
        const machineNo = String(req.body?.machine_no || "").trim();
        const productName = String(req.body?.product_name || "").trim();
        // Optional, backward-compatible: the queued report's own mode lets this check apply
        // the same standard-resolution rule as createTempReport. Absent -> legacy inference.
        const operationMode = normalizeOperationMode(req.body?.operation_mode);
        const workType = String(req.body?.work_type || "").trim().slice(0, 40) || null;

        if (!workerId || !processId || !workDate || !shift || !machineNo || !productName) {
            return res.status(400).json({ success: false, message: "Thiếu thông tin kiểm tra báo cáo trùng" });
        }

        const workDateError = validateWorkerWorkDate(workDate);
        if (workDateError) {
            return res.status(422).json({ success: false, message: workDateError });
        }

        // The frontend duplicate-check request historically sends the aggregate display
        // fields (machine_no/product_name), while the final submit also sends machine_lines.
        // Reconstruct aligned MAI pairs for this backward-compatible preflight path.
        const submittedLines = Array.isArray(req.body?.machine_lines) && req.body.machine_lines.length
            ? req.body.machine_lines
            : (Number(processId) === 2 && operationMode === "MACHINE"
                ? (() => {
                    const machines = machineNo.split(",").map((value) => value.trim()).filter(Boolean);
                    const products = productName.split(",").map((value) => value.trim()).filter(Boolean);
                    if (machines.length < 2 || machines.length !== products.length) return [];
                    return machines.map((machine_code, index) => ({
                        machine_code,
                        product_code: products[index]
                    }));
                })()
                : []);
        const isMaiMachineGroup = Number(processId) === 2
            && submittedLines.length > 1
            && operationMode === "MACHINE";

        let report = null;
        if (isMaiMachineGroup) {
            // Mài multi-machine payloads carry a display-only comma-separated parent product_name.
            // Resolve each actual machine/product pair independently; never ask the standard resolver
            // to find one historical standard for the aggregate display string.
            for (const [index, line] of submittedLines.entries()) {
                const lineMachine = String(line?.machine_code || "").trim();
                const lineProduct = String(line?.product_code || "").trim();
                const masterValidation = await validateMasterData({
                    workerId, processId, machineNo: lineMachine, productName: lineProduct,
                    defects: [], deductions: [], workDate, operationMode: "MACHINE",
                    operationType: normalizeOperationType(req.body?.operation_type), workType
                });
                if (!masterValidation.valid) {
                    return res.status(422).json({
                        success: false,
                        code: "MAI_MACHINE_LINE_MASTER_INVALID",
                        message: `Máy/sản phẩm ở dòng ${index + 1} không hợp lệ`,
                        errors: { machine_code: lineMachine, product_code: lineProduct, ...masterValidation.errors }
                    });
                }
                const duplicate = await ProductionTemp.findSimilarReport({
                    workerId, processId, workDate, shift,
                    machineNo: masterValidation.machineCode,
                    productName: masterValidation.productCode
                });
                if (duplicate && !report) report = duplicate;
            }
        } else {
            const masterValidation = await validateMasterData({
                workerId, processId, machineNo, productName, defects: [], deductions: [],
                workDate, operationMode,
                operationType: normalizeOperationType(req.body?.operation_type), workType
            });
            if (!masterValidation.valid) {
                return res.status(422).json({
                    success: false,
                    message: "Máy hoặc sản phẩm không khớp danh mục hệ thống",
                    errors: masterValidation.errors
                });
            }
            report = await ProductionTemp.findSimilarReport({
                workerId, processId, workDate, shift,
                machineNo: masterValidation.machineCode,
                productName: masterValidation.productCode
            });
        }

        return res.status(200).json({
            success: true,
            duplicate: Boolean(report),
            data: report || null,
            message: report
                ? "Đã tồn tại báo cáo cùng nhân viên, ngày, ca, máy và sản phẩm"
                : "Không có báo cáo tương tự"
        });
    } catch (error) {
        // Structured, non-sensitive diagnostics: which step failed and with which
        // business code. No tokens, no worker identity, no request body dump.
        try {
            console.error("CHECK SIMILAR REPORT ERROR:", JSON.stringify({
                event: "check_similar_failed",
                requestId: req.headers?.["x-request-id"] || null,
                rayId: req.headers?.["cf-ray"] || null,
                processId: toPositiveInteger(req.body?.process_id) || null,
                machineNo: String(req.body?.machine_no || "").trim().slice(0, 40) || null,
                productName: String(req.body?.product_name || "").trim().slice(0, 80) || null,
                status: error.status || 500,
                code: error.code || null,
                businessError: Boolean(error.isPublic),
                sqlCode: /^ER_/.test(String(error.code || "")) ? String(error.code) : (error.sqlState ? String(error.sqlState) : null),
                message: String(error.message || "").slice(0, 300),
                // Business-error details are ids/codes only (process, product, work types); never request bodies.
                details: error.isPublic && error.details && typeof error.details === "object" ? JSON.stringify(error.details).slice(0, 500) : null,
                failedAt: String(error.stack || "").split("\n").slice(1, 4).map((line) => line.trim().replace(/\(.*[\\/]/, "(")),
            }));
        } catch { /* logging must never change the business response */ }
        return res.status(error.status || 500).json({ success: false, code: error.code || undefined, message: publicMessage(error, "Không thể kiểm tra báo cáo trùng") });
    }
};

exports.createTempReport = async (req, res) => {
    let data = null;
    try {
        const workerId =
            toPositiveInteger(
                req.user?.worker_id
            );

        const processId =
            toPositiveInteger(
                req.body?.process_id
            );

        let extraDataInput = req.body?.extra_data && typeof req.body.extra_data === "object" && !Array.isArray(req.body.extra_data)
            ? { ...req.body.extra_data }
            : {};
        const implicitGcNonProductWork = isImplicitGcNonProductWork(req.body);
        const isNonProductWorkWithinProcess = (extraDataInput.non_product_work === true || implicitGcNonProductWork)
            && processId !== 30002 && processId !== 60006;
        // Persist the effective classification used by report validation and the
        // master-data check. A valid Xuất nhập/KTCD/TAIPP entry may omit the flag.
        if (implicitGcNonProductWork) extraDataInput.non_product_work = true;


        if (!workerId) {
            return res.status(400).json({
                success: false,
                message:
                    "Tài khoản chưa có thông tin nhân viên"
            });
        }


        if (!processId) {
            return res.status(400).json({
                success: false,
                message:
                    "Công đoạn không hợp lệ"
            });
        }


        if (!req.body.work_date) {
            return res.status(400).json({
                success: false,
                message:
                    "Thiếu ngày làm việc"
            });
        }


        const workDateError = validateWorkerWorkDate(req.body.work_date);
        if (workDateError) {
            return res.status(422).json({
                success: false,
                message: workDateError
            });
        }


        if (!req.body.shift) {
            return res.status(400).json({
                success: false,
                message:
                    "Thiếu ca làm việc"
            });
        }

        // client_request_id là khóa idempotency do client sinh ra và phải được
        // tái sử dụng khi retry cùng một lần gửi. DB có UNIQUE(worker_id, client_request_id).
        const clientRequestId = String(req.body?.client_request_id || "").trim();
        if (!clientRequestId || clientRequestId.length > 64) {
            return res.status(400).json({
                success: false,
                code: "CLIENT_REQUEST_ID_REQUIRED",
                message: "Thiếu mã yêu cầu gửi báo cáo. Vui lòng tải lại biểu mẫu và gửi lại."
            });
        }


        // =================================================
        // VALIDATE DỮ LIỆU NGHIỆP VỤ
        // =================================================

        const validation =
            profile.measure('business_validation', () => validateProductionReport(
                req.body,
                { skipActualOutputFormula: true }
            ));


        if (!validation.valid) {
            return sendValidationError(res, "Dữ liệu báo cáo không hợp lệ", validation.errors);
        }


        const defects =
            validation.normalized.defects;

        const deductions =
            validation.normalized.deductions;

        // Thời gian công nhân vẫn dùng total_time / actual_time hiện có.
        // machine_lines chỉ lưu thời gian chạy riêng của từng máy.
        const operationType = String(req.body?.operation_type || "").trim().toUpperCase() || null;
        const operationMode = String(req.body?.operation_mode || req.body?.execution_method || "").trim().toUpperCase() || null;
        const submittedMachineLines = Array.isArray(req.body?.machine_lines)
            ? req.body.machine_lines
            : Array.isArray(req.body?.machines)
                ? req.body.machines.map((item) => ({
                    machine_code: item.machine_code,
                    product_code: item.product_code || validation.normalized.product_name,
                    machine_time_hours: item.machine_time_hours ??
                        ((Number(item.running_hours || 0) * 60 + Number(item.running_minutes || 0)) / 60),
                    ok_quantity: item.ok_quantity ?? item.okQuantity ?? 0,
                    ng_quantity: item.ng_quantity ?? item.ngQuantity ?? 0
                }))
                : [];

        // Accept both API snake_case and frontend camelCase quantity keys.
        // Nullish fallback is intentional: a valid numeric 0 must remain 0,
        // while a missing snake_case key can still use the camelCase value.
        const rawMachineLines = submittedMachineLines.map((line) => ({
            ...line,
            ok_quantity: line?.ok_quantity ?? line?.okQuantity ?? 0,
            ng_quantity: line?.ng_quantity ?? line?.ngQuantity ?? 0
        }));

        const machinePolicy = getProcessMachinePolicy(processId);
        const extraDataValidation = await validateProcessExtraData({ processCode: machinePolicy.code, extraData: extraDataInput });
        if (!extraDataValidation.valid) {
            return sendValidationError(res, "Thông tin riêng công đoạn không hợp lệ", extraDataValidation.errors);
        }
        extraDataInput = extraDataValidation.extraData;
        const normalizedMachineNo = String(validation.normalized.machine_no || req.body?.machine_no || "").trim();
        const modeError = machineModeError({ machinePolicy, operationMode, rawMachineLines, normalizedMachineNo, isCreate: true, isNonProductWorkWithinProcess });
        if (modeError) return sendValidationError(res, modeError.message, modeError.errors);

        let machineValidation = { valid: true, lines: [], totals: null, errors: {} };
        if (rawMachineLines.length > 0) {
            machineValidation = await validateMachineLines({
                processId,
                machineLines: rawMachineLines,
                operationType,
                operationMode: "MACHINE",
                maxMachines: machinePolicy.maxMachines || 4,
                allowZeroQuantity: isNonProductWorkWithinProcess || machinePolicy.code === "CVK",
                workDate: req.body.work_date,
                report: { ...validation.normalized, extra_data: extraDataInput }
            });
            if (!machineValidation.valid) {
                return sendValidationError(res, "Thông tin máy hoặc thời gian máy không hợp lệ", machineValidation.errors);
            }
        } else if (!isNonProductWorkWithinProcess && !["MAI", "DO"].includes(machinePolicy.code) && operationMode === "MACHINE" && !normalizedMachineNo) {
            return res.status(422).json({
                success: false,
                message: "Vui lòng chọn máy",
                errors: { machine_no: "Máy không được để trống" }
            });
        }

        const factoryRuleValidation = isNonProductWorkWithinProcess ? { valid: true, errors: {} } : await validateFactoryMachineRules({
            processCode: machinePolicy.code,
            processId,
            machineLines: machineValidation.lines.length
                ? machineValidation.lines
                : (normalizedMachineNo ? [{ machine_code: normalizedMachineNo }] : [])
        });
        if (!factoryRuleValidation.valid) {
            return sendValidationError(res, "Cách sử dụng máy không đúng quy tắc thực tế tại xưởng", factoryRuleValidation.errors);
        }
        // Machine-worker capacity is checked again under the submission transaction
        // after capacity keys are locked. Do not run the same two-query check here:
        // it spends Worker subrequests and can race before the authoritative lock.


        // =================================================
        // KIỂM TRA DANH MỤC MÁY, SẢN PHẨM, NG, TRỪ GIỜ
        // =================================================

        const firstMachineLine = machineValidation.lines[0] || null;
        const masterValidation =
            await validateMasterData({
                workerId,
                processId,

                machineNo:
                    firstMachineLine?.machine_code || validation.normalized.machine_no,

                productName:
                    firstMachineLine?.product_code || validation.normalized.product_name,

                defects,
                deductions,
                ttOk: validation.normalized.tt_ok,
                ttNg: validation.normalized.tt_ng,
                extraData: extraDataInput,
                actualOutput: validation.normalized.actual_output,
                // Machine-line reports validate each line's OK/NG/output in validateMachineLines.
                // Do not compare aggregate output against only the first machine's defects.
                skipActualOutputValidation: Array.isArray(machineValidation.lines) && machineValidation.lines.length > 0,
                allowEmptyMachine: operationMode === "MANUAL" || machinePolicy.mode === "MANUAL_ONLY" || (["MAI", "DO"].includes(machinePolicy.code) && rawMachineLines.length === 0 && !normalizedMachineNo),
                operationMode,
                operationType: validation.normalized.operation_type ?? req.body.operation_type,
                workDate: req.body.work_date,
                workType: req.body.work_type || extraDataInput.work_type,
                resolvedStandardSnapshot: req._manual_output_standard_snapshot || null,
                nonProductWork: isNonProductWorkWithinProcess
            });


        if (!masterValidation.valid) {
            // Preserve the authoritative assignment check and distinguish authorization from validation.
            if (masterValidation.assignmentForbidden) return res.status(403).json({success:false,code:'PROCESS_SCOPE_FORBIDDEN',message:masterValidation.errors.process_id});
            return res.status(422).json({
                success: false,
                message:
                    "Dữ liệu không khớp danh mục hệ thống",
                errors:
                    masterValidation.errors
            });
        }


        data = buildProductionTempReportPayload({
            requestBody: req.body, validation, machineValidation, masterValidation,
            extraDataInput, workerId, processId, operationMode, clientRequestId
        });

        // =================================================
        // LƯU BÁO CÁO
        // Chỉ khai báo result đúng 1 lần
        // =================================================

        // Cloudflare previously normalized these rows through a runtime override.
        // Keep the same pre-submission ordering without mutating module exports.
        const submissionDetails = process.env.KTC_CLOUDFLARE_WORKER === "true"
            ? await require("../services/cloudflareTempReportNormalization").normalizeTempChildRows(defects, deductions, data.process_id)
            : { defects, deductions };
        const result =
            await profile.measure('persistence', () => submissionService.createValidatedReport({
                    data,
                    ...submissionDetails,
                    machineLines: machineValidation.lines,
                    audit: {
                        userId: req.user?.id,
                        note: "Công nhân tạo báo cáo",
                        description: "Công nhân tạo báo cáo sản xuất chờ duyệt",
                        ...requestMeta(req)
                    }
                }, masterValidation.processCode));


        if (!result.duplicate) {
            invalidateDashboardCache();
            invalidateManagerReportLists();
        }
        queuePostCreateSideEffects({
            result,
            workerId,
            processId,
            data
        });

        return res
            .status(
                result.duplicate
                    ? 200
                    : 201
            )
            .json({
                success: true,

                duplicate:
                    result.duplicate,

                duplicate_reason:
                    result.duplicate_reason || null,

                message:
                    result.duplicate
                        ? "Yêu cầu này đã được ghi nhận trước đó"
                        : "Lưu báo cáo thành công",

                id:
                    result.id,

                // Existing clients continue using id; newer clients can consume every per-machine report.
                ids:
                    Array.isArray(result.ids) ? result.ids : (result.id ? [result.id] : []),

                reports:
                    Array.isArray(result.reports) ? result.reports : [],

                data:
                    result.existing_report || null
            });
    } catch (error) {
        console.error(
            "CREATE TEMP REPORT ERROR:",
            error
        );

        if (error.code === "DUPLICATE_PRODUCTION_REPORT" || error.code === "DUPLICATE_CONFIRMATION_REQUIRED") {
            const existing = error.existing_report || null;
            let duplicateConfirmationToken = null;
            if (existing?.id && data?.logical_duplicate_key) {
                duplicateConfirmationToken = issueDuplicateConfirmation({
                    workerId: data.worker_id,
                    logicalDuplicateKey: data.logical_duplicate_key,
                    existingReportId: existing.id,
                    existingReportType: existing.report_type || 'temp',
                });
            }
            return res.status(409).json({
                success: false,
                code: error.code === "DUPLICATE_CONFIRMATION_REQUIRED" ? error.code : "DUPLICATE_PRODUCTION_REPORT",
                duplicate: true,
                duplicate_reason: "similar_report",
                duplicate_confirmation_token: duplicateConfirmationToken,
                data: existing,
                message: publicMessage(error, "Đã tồn tại báo cáo cùng công nhân/ngày/ca/máy/sản phẩm")
            });
        }
        return res.status(error.status || 500).json({
            success: false,
            code: error.code || undefined,
            message: publicMessage(error, "Không thể tạo báo cáo")
        });
    }
};

exports.getMyTempReports = async (req, res) => {
    try {
        const workerId = toPositiveInteger(req.user?.worker_id);
        if (!workerId) {
            return res.status(400).json({ success: false, message: "Tài khoản chưa có thông tin nhân viên" });
        }
        const data = await ProductionTemp.getHistoryByWorker(workerId);
        return res.status(200).json({ success: true, data });
    } catch (error) {
        console.error("GET MY TEMP REPORTS ERROR:", error);
        return res.status(500).json({ success: false, message: publicMessage(error, "Lỗi lấy lịch sử báo cáo") });
    }
};

