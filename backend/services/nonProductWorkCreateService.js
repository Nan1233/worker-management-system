const { query, getConnection, beginReadCommittedTransaction, commit, rollback } = require("../models/productionTempModelShared");
const NonProductWorkModel = require("../models/nonProductWorkCreateModel");
const createModel = require("../models/productionTempCreateModel");
const { resolveInitialTrainingSnapshot } = require("./trainingSnapshotService");
const { buildLogicalDuplicateKey, normalizeNonProductWorkType } = require("../utils/logicalDuplicateReportIdentity");
const { verifyDuplicateConfirmation } = require("./duplicateConfirmationService");
const { parseExtraData } = require("../../shared/productionMetricPrimitives.cjs");

const PROCESS_CODE = "CVK";
// DB hiện tại: processes.id = 30002 cho process_code = CVK.
// 60006 chỉ còn là ID cũ của dữ liệu lịch sử, không dùng cho báo cáo mới.
const PROCESS_ID = 30002;
const ALLOWED_WORK_TYPES = new Set([
  "XUATNHAP",
  "KTCD",
  "TAIPP",
  "XUẤT NHẬP",
  "HỖ TRỢ",
  "KHO",
  "VỆ SINH",
  "CÔNG VIỆC KHÁC",
]);

function normalizeWorkType(value) {
  const raw = String(value ?? "").trim();
  const normalized = normalizeNonProductWorkType(raw).toUpperCase();
  if (normalized === "XUATNHAP") return "XUATNHAP";
  if (normalized === "KTCD") return "KTCD";
  if (normalized === "TAIPP") return "TAIPP";
  if (normalized === "XUẤT NHẬP" || normalized === "XUAT NHAP" || normalized === "XUẤT" || normalized === "NHẬP" || normalized === "NHAP" || normalized === "XUẤT/NHẬP" || normalized === "XUAT/NHAP") return "XUẤT NHẬP";
  if (normalized === "HỖ TRỢ" || normalized === "HO TRO") return "HỖ TRỢ";
  if (normalized === "KHO") return "KHO";
  if (normalized === "VỆ SINH" || normalized === "VE SINH") return "VỆ SINH";
  if (normalized === "CÔNG VIỆC KHÁC" || normalized === "CONG VIEC KHAC") return "CÔNG VIỆC KHÁC";
  return normalized;
}

function getWorkType(data) {
  return normalizeWorkType(data?.work_type || data?.workType || data?.extra_data?.work_type || data?.extra_data?.workType);
}

async function findExisting({ workerId, workDate, shift, workType }, executor) {
  return NonProductWorkModel.findExisting({ workerId, workDate, shift, workType, processId: PROCESS_ID }, executor);
}

async function createCompleteReport(payload = {}, { acquireConnection = getConnection } = {}) {
  const data = payload?.data && typeof payload.data === "object" ? payload.data : payload;
  const defects = Array.isArray(payload?.defects) ? payload.defects : [];
  const deductions = Array.isArray(payload?.deductions) ? payload.deductions : [];
  const audit = payload?.audit && typeof payload.audit === "object" ? payload.audit : {};
  const workerId = Number(data?.worker_id);
  const requestedProcessId = Number(data?.process_id);
  // Normalize the serialized and object forms identically before reading work
  // type or checking for an embedded XLBV mapping.
  const incomingExtra = parseExtraData(data?.extra_data, true);
  const workType = getWorkType({ ...data, extra_data: incomingExtra });
  // This producer is also callable directly: never let it relabel an XLBV
  // request or carry an XLBV mapping into a CVK report.
  if (Object.hasOwn(incomingExtra, "xlbv_mapping_v1")
      || String(data?.process_code || "").trim().toUpperCase() === "XLBV") {
    const error = new Error("Không hỗ trợ chuyển báo cáo XLBV sang CVK");
    error.status = 422; error.code = "XLBV_NON_PRODUCT_ROUTE_CONFLICT"; error.isPublic = true;
    throw error;
  }
  if (!Number.isInteger(workerId) || workerId <= 0) { const error = new Error("Không xác định được nhân viên"); error.status = 422; error.code = "WORKER_REQUIRED"; error.isPublic = true; throw error; }
  if (!ALLOWED_WORK_TYPES.has(workType)) { const error = new Error("Loại công việc CVK không hợp lệ"); error.status = 422; error.code = "NON_PRODUCT_WORK_TYPE_INVALID"; error.isPublic = true; throw error; }

  data.process_id = PROCESS_ID;
  data.process_code = PROCESS_CODE;
  data.worker_id = workerId;
  data.workerId = workerId;
  data.operation_mode = "MANUAL";
  data.operation_type = null;
  data.machine_no = null;
  data.product_name = null;
  data.standard_output = 0;
  data.standard_version_id = null;
  data.machine_standard_id = null;
  data.actual_output = 0;
  data.tt_ok = 0;
  data.tt_ng = 0;
  data.deduction_time = Number(data.deduction_time) || 0;
  data.work_type = workType;
  data.extra_data = { ...incomingExtra, work_type: workType, process_code: PROCESS_CODE, non_product_work: true };

  const logicalDuplicateKey = buildLogicalDuplicateKey({ workerId, processId: PROCESS_ID, processCode: PROCESS_CODE, workDate: data.work_date, shift: data.shift, operationMode: "MANUAL", machineNo: null, productName: null, workType, machineLines: [] });
  data.logical_duplicate_key = logicalDuplicateKey;
  const connection = await acquireConnection();
  try {
    await beginReadCommittedTransaction(connection);
    // This service can be called independently of submission routing. Verify
    // the fixed CVK process ID against the database before relabeling a row.
    const cvkProcessRows = await query(connection, 'SELECT process_code FROM processes WHERE id=? LIMIT 1', [PROCESS_ID]);
    if (String(cvkProcessRows?.[0]?.process_code || '').trim().toUpperCase() !== PROCESS_CODE) {
      const error = new Error('Mã công đoạn CVK không khớp dữ liệu gốc');
      error.status = 422; error.code = 'CVK_PROCESS_IDENTITY_CONFLICT'; error.isPublic = true;
      throw error;
    }
    // Reject an independently invoked CVK producer when the incoming ID
    // actually belongs to XLBV (or any other known process). Only the
    // documented missing legacy alias 60006 is accepted.
    if (Number.isInteger(requestedProcessId) && requestedProcessId > 0 && requestedProcessId !== PROCESS_ID) {
      const requestedRows = await query(connection, 'SELECT process_code FROM processes WHERE id=? LIMIT 1', [requestedProcessId]);
      const requestedCode = String(requestedRows?.[0]?.process_code || '').trim().toUpperCase();
      if (requestedCode !== PROCESS_CODE && !(requestedProcessId === 60006 && !requestedRows?.length)) {
        const error = new Error('Yêu cầu CVK mang mã công đoạn khác');
        error.status = 422; error.code = 'CVK_REQUEST_PROCESS_CONFLICT'; error.isPublic = true;
        throw error;
      }
    }
    const clientRequestId = String(data.client_request_id || "").trim();
    if (!clientRequestId) { const error = new Error("Thiếu mã yêu cầu gửi báo cáo"); error.status = 400; error.code = "CLIENT_REQUEST_ID_REQUIRED"; error.isPublic = true; throw error; }

    // Use the same database-backed lock order as regular production reports.
    // Without these locks, two concurrent CVK requests can both pass the
    // read-before-insert checks and create duplicate rows.
    await createModel.lockClientRequestId(workerId, clientRequestId, connection);
    const previousRequest = await createModel.findByClientRequest(workerId, clientRequestId, connection);
    if (previousRequest) {
      const {KEY,assertFingerprint}=require('./submissionRequestFingerprint');
      assertFingerprint([previousRequest],data.extra_data?.[KEY]);
      const {request_fingerprint,...publicRow}=previousRequest;
      await commit(connection); return { id: Number(previousRequest.id), duplicate: true, duplicate_reason: "request_id", existing_report: publicRow };
    }

    // A different request ID can still represent the same logical CVK task.
    // Serialize that identity separately before checking pending/approved rows.
    await createModel.lockLogicalDuplicateKey(logicalDuplicateKey, connection);
    const existing = await findExisting({ workerId, workDate: data.work_date, shift: data.shift, workType }, connection);
    if (existing && !data.force_create) { const error = new Error("Đã có báo cáo CVK cùng nhân viên, ngày, ca và công việc"); error.status = 409; error.code = "DUPLICATE_CONFIRMATION_REQUIRED"; error.isPublic = true; error.existing_report = existing; error.details = existing; throw error; }
    if (existing && data.force_create) {
      const confirmation = verifyDuplicateConfirmation(data.duplicate_confirmation_token, { workerId, logicalDuplicateKey, existingReportId: existing.id, existingReportType: existing.report_type || "temp" });
      if (!confirmation.valid) { const error = new Error("Xác nhận tạo báo cáo trùng không hợp lệ hoặc đã hết hạn"); error.status = 409; error.code = "DUPLICATE_CONFIRMATION_REQUIRED"; error.isPublic = true; error.existing_report = existing; error.details = { reason: confirmation.reason, existing }; throw error; }
    } else if (data.force_create) { const error = new Error("Không có báo cáo trùng hợp lệ để xác nhận tạo lần thứ hai"); error.status = 409; error.code = "DUPLICATE_CONFIRMATION_REQUIRED"; error.isPublic = true; throw error; }
    const trainingSnapshot = await resolveInitialTrainingSnapshot({ executor: connection, workerId, processId: PROCESS_ID, workDate: data.work_date, trainingPercent: data.training_percent });
    data.training_percent_snapshot = Number(trainingSnapshot);
    const auditUserId = Number(audit?.userId || 0);
    if (!Number.isInteger(auditUserId) || auditUserId <= 0) { const error = new Error("Không xác định được người tạo báo cáo để ghi audit"); error.code = "REPORT_AUDIT_ACTOR_REQUIRED"; throw error; }
    const tempId = await createModel.create(data, connection);
    await createModel.createDefects(tempId, PROCESS_ID, defects, connection);
    await createModel.createDeductions(tempId, PROCESS_ID, deductions, connection);
    await createModel.logAction({ reportType: "temp", reportId: tempId, userId: auditUserId, action: "CREATE", note: audit?.note || "Công nhân tạo báo cáo CVK", ipAddress: audit?.ipAddress || null, userAgent: audit?.userAgent || null }, connection);
    await NonProductWorkModel.recordCreateActivity(connection, [auditUserId, String(tempId), `Công nhân tạo báo cáo ${workType} chờ duyệt`, JSON.stringify({ processId: PROCESS_ID, processCode: PROCESS_CODE, workDate: data.work_date, shift: data.shift, workType, clientRequestId, logicalDuplicateKey }), audit?.ipAddress || null, audit?.userAgent || null]);
    await commit(connection);
    return { id: Number(tempId), duplicate: false, duplicate_reason: null, existing_report: null, logical_duplicate_key: logicalDuplicateKey };
  } catch (error) { try { await rollback(connection); } catch {} throw error; }
  finally { await connection.release(); }
}

module.exports = { PROCESS_CODE, PROCESS_ID, ALLOWED_WORK_TYPES, normalizeWorkType, getWorkType, findExisting, createCompleteReport };