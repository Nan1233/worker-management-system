const ReviewModel = require("../models/productionTempReviewModel");
const approvalModel = require("../models/productionTempApprovalModel");
const { createStandardResolver } = require("./standardResolutionService");

const approvalStage = async (name, task) => {
  const started = Date.now();
  console.log(`[KTC][APPROVAL_TRACE] START ${name}`);
  try {
    const result = await task();
    console.log(`[KTC][APPROVAL_TRACE] END ${name} ms=${Date.now() - started}`);
    return result;
  } catch (error) {
    console.error(`[KTC][APPROVAL_TRACE] ERROR ${name} ms=${Date.now() - started} code=${error?.code || ''} message=${String(error?.message || error).slice(0, 300)}`);
    throw error;
  }
};

async function ensureLegacyMachineLines(targets) {
  const normalized = (Array.isArray(targets) ? targets : [])
    .map((item) => typeof item === "object" ? item : { id: item })
    .map((item) => Number(item?.id))
    .filter((id) => Number.isInteger(id) && id > 0);
  if (!normalized.length) return;
  const [reports] = await ReviewModel.findLegacyReports(normalized);
  for (const report of reports || []) {
    const rawMachine = String(report.machine_no || "").trim();
    const rawProduct = String(report.product_name || "").trim();
    // A legacy report may encode multiple machines/products in comma-separated fields.
    // Never silently backfill only the first item: that loses machine-level attribution.
    const machineParts = rawMachine.split(",").map((value) => value.trim()).filter(Boolean);
    const productParts = rawProduct.split(",").map((value) => value.trim()).filter(Boolean);
    if (machineParts.length !== 1 || productParts.length !== 1) {
      const error = new Error(`Báo cáo máy #${report.id} có nhiều máy/sản phẩm hoặc dữ liệu chưa rõ; cần kiểm tra trước khi duyệt.`);
      error.status = 409;
      error.code = "LEGACY_MACHINE_LINE_REQUIRES_REVIEW";
      error.isPublic = true;
      throw error;
    }
    const machineCode = machineParts[0] || "";
    const productCode = productParts[0] || "";
    if (!machineCode || !productCode) {
      const error = new Error(`Báo cáo máy #${report.id} thiếu mã máy hoặc mã sản phẩm; không thể tự tạo dòng máy an toàn. Hãy bổ sung dữ liệu nguồn rồi thử duyệt lại.`);
      error.status = 409;
      error.code = "LEGACY_MACHINE_LINE_REQUIRES_REVIEW";
      error.isPublic = true;
      throw error;
    }
    const actualTime = Number(report.actual_time || 0);
    if (!Number.isFinite(actualTime) || actualTime <= 0 || actualTime > 12) {
      const error = new Error(`Báo cáo máy #${report.id} thiếu giờ máy hợp lệ (0–12 giờ); cần kiểm tra trước khi duyệt.`);
      error.status = 409;
      error.code = "LEGACY_MACHINE_LINE_REQUIRES_REVIEW";
      error.isPublic = true;
      throw error;
    }
    // Reports that already have machine lines are filtered out by the NOT EXISTS above (one query for the whole batch).
    let machine = null;
    try {
      const [machines] = await ReviewModel.findActiveMachines(Number(report.process_id), machineCode);
      if ((machines || []).length !== 1) {
        const error = new Error(`Mã máy ${machineCode} của báo cáo #${report.id} không khớp duy nhất với máy đang hoạt động trong công đoạn; cần kiểm tra danh mục máy.`);
        error.status = 409;
        error.code = "LEGACY_MACHINE_LINE_REQUIRES_REVIEW";
        error.isPublic = true;
        throw error;
      }
      machine = machines[0];
    } catch (cause) {
      if (cause?.code === "LEGACY_MACHINE_LINE_REQUIRES_REVIEW") throw cause;
      console.error(`[KTC] Machine lookup failed for temp #${report.id}: ${cause.message}`);
      const error = new Error(`Không thể xác minh mã máy của báo cáo #${report.id}; chưa duyệt báo cáo để tránh sai dữ liệu.`);
      error.status = 409;
      error.code = "LEGACY_MACHINE_LINE_BACKFILL_FAILED";
      error.isPublic = true;
      error.cause = cause;
      throw error;
    }
    // Resolve the canonical standard from the active machine + product + work date.
    // Never copy the parent report's possibly stale standard into a synthetic machine line.
    // The resolver also rejects a CUT/NEST operation that conflicts with machines.gc_work_type.
    let resolved;
    try {
      const resolver = createStandardResolver();
      resolved = await resolver.resolveStandard({
        processId: Number(report.process_id),
        productCode,
        machineId: Number(machine.id),
        machineCode: machine.machine_code,
        workDate: report.work_date,
        // For machine reports, the machine master is the source of truth for Cắt/Lồng.
        // Imported legacy operation_type can be wrong (e.g. ML* machine stored as CUT).
        // Omit the report's explicit type here so resolveStandard derives it from machines.gc_work_type.
        workType: null,
      });
    } catch (cause) {
      if (cause?.code === "GC_WORK_TYPE_MISMATCH" || cause?.code === "GC_WORK_TYPE_UNRESOLVED"
          || cause?.code === "STANDARD_EFFECTIVE_RANGE_CONFLICT" || cause?.code === "PRODUCT_ALIAS_CONFLICT"
          || cause?.code === "HISTORICAL_STANDARD_NOT_FOUND" || cause?.code === "STANDARD_WORK_TYPE_MISMATCH"
          || cause?.code === "MACHINE_NOT_FOUND") {
        const error = new Error(`Không thể tự khôi phục dòng máy cho báo cáo #${report.id}: ${cause.message}. Cần sửa dữ liệu nguồn trước khi duyệt.`);
        error.status = 409;
        error.code = "LEGACY_MACHINE_LINE_REQUIRES_REVIEW";
        error.isPublic = true;
        error.cause = cause;
        throw error;
      }
      throw cause;
    }
    const standardOutput = Number(resolved?.standardOutput || 0);
    if (!Number.isFinite(standardOutput) || standardOutput <= 0) {
      const error = new Error(`Không xác minh được định mức cho báo cáo #${report.id}; cần kiểm tra dữ liệu nguồn trước khi duyệt.`);
      error.status = 409;
      error.code = "LEGACY_MACHINE_LINE_REQUIRES_REVIEW";
      error.isPublic = true;
      throw error;
    }
    const actualOutput = Number(report.actual_output || 0);
    const maxOutput = standardOutput * actualTime;
    const earnedStandardHours = actualOutput / standardOutput;
    try {
      await ReviewModel.insertLegacyMachineLine([Number(report.id),null,Number(machine.id),machine.machine_code, resolved.productStandardId || null,
         resolved.standardVersionId || null,resolved.machineStandardId || null,productCode,actualTime,standardOutput,
         resolved.standardTimeSeconds || null,resolved.source || "LEGACY",
         Number(report.tt_ok || 0),Number(report.tt_ng || 0),
         maxOutput,actualOutput,earnedStandardHours,"[]",1]);
    } catch (cause) {
      console.error(`[KTC] Legacy machine-line backfill failed for temp #${report.id}: ${cause.message}`);
      const error = new Error(`Không thể khôi phục dòng máy cho báo cáo #${report.id}; chưa duyệt báo cáo để tránh sai dữ liệu.`);
      error.status = 409;
      error.code = "LEGACY_MACHINE_LINE_BACKFILL_FAILED";
      error.isPublic = true;
      error.cause = cause;
      throw error;
    }
  }
}

// Repair stale machine_id values on existing temporary machine lines before approval.
// Older reports can contain a valid machine_code but an old/wrong machine_id; resolve the
// canonical machine again from the process + machine code so approval can validate the snapshot.
async function repairMachineLineReferences(targets) {
  const ids = [...new Set((Array.isArray(targets) ? targets : [])
    .map((item) => typeof item === "object" ? item?.id : item)
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0))];
  if (!ids.length) return;
  await ReviewModel.repairMachineLineReferences(ids);
}

const approvalQueues = new Map();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isLockWaitTimeout = (error) => Number(error?.errno) === 1205 || /lock wait timeout exceeded|error 1205/i.test(String(error?.message || ""));

function approvalQueueKey(targets) {
  return [...new Set((Array.isArray(targets) ? targets : [])
    .map((item) => typeof item === "object" ? item?.id : item)
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0))]
    .sort((a, b) => a - b)
    .join(",");
}

async function loadAlreadyApproved(reportIds, reviewerId, isAdmin) {
  const ids = [...new Set((Array.isArray(reportIds) ? reportIds : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  if (!ids.length) return null;
  const [rows] = await ReviewModel.findAlreadyApproved(ids, reviewerId, isAdmin);
  const byTemp = new Map();
  for (const row of rows || []) {
    const key = Number(row.source_temp_id);
    if (!byTemp.has(key)) byTemp.set(key, row);
  }
  if (byTemp.size !== ids.length) return null;
  const approvedIds = ids.map((id) => Number(byTemp.get(id).id));
  const dates = [...new Set(ids.map((id) => {
    const value = byTemp.get(id).work_date;
    return value instanceof Date
      ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
      : String(value || "").slice(0, 10);
  }).filter(Boolean))];
  return { count: ids.length, temp_ids: ids, approved_ids: approvedIds, dates };
}

async function approveSelectedSerialized(targets, reviewerId, isAdmin) {
  const key = approvalQueueKey(targets);
  const previous = approvalQueues.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  approvalQueues.set(key, current);
  await previous;
  try {
    const reportIds = [...new Set((Array.isArray(targets) ? targets : [])
      .map((item) => typeof item === "object" ? item?.id : item)
      .map(Number)
      .filter((id) => Number.isInteger(id) && id > 0))];

    const alreadyApproved = await loadAlreadyApproved(reportIds, reviewerId, isAdmin);
    if (alreadyApproved) return alreadyApproved;

    for (const delay of [0, 250, 750]) {
      if (delay) await sleep(delay);
      try {
        return await approvalModel.approveSelected(targets, reviewerId, isAdmin);
      } catch (error) {
        if (!isLockWaitTimeout(error)) throw error;
        const recovered = await loadAlreadyApproved(reportIds, reviewerId, isAdmin);
        if (recovered) return recovered;
      }
    }
    const error = new Error("Yêu cầu duyệt báo cáo đang bị yêu cầu khác xử lý. Vui lòng thử lại.");
    error.status = 409;
    error.code = "APPROVAL_CONCURRENT_CONFLICT";
    error.isPublic = true;
    throw error;
  } finally {
    release();
    if (approvalQueues.get(key) === current) approvalQueues.delete(key);
  }
}

module.exports = {
  ...approvalModel,
  async approveSelected(targets, reviewerId, isAdmin = false) {
    await approvalStage("ensureLegacyMachineLines", () => ensureLegacyMachineLines(targets));
    await approvalStage("repairMachineLineReferences", () => repairMachineLineReferences(targets));
    return approvalStage("approveSelectedSerialized", () => approveSelectedSerialized(targets, reviewerId, isAdmin));
  },
};