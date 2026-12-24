const { invalidateDashboardCache } = require("./dashboardSummaryCache");
const defaultReviewModel = require("../models/productionTempReviewModel");
const AuditService = require("./auditService");
const { getConnection, beginTransaction, commit, rollback, query: transactionQuery } = require("../models/productionTempModelShared");
const { toDateKey } = require("../utils/dateKey");
const { createReviewNotificationDelivery } = require("./reviewNotificationService");
function createReviewService({ executor, acquireConnection, deliverNotifications } = {}) {
  if (Boolean(executor) !== Boolean(acquireConnection)) throw new Error("REVIEW_EXECUTOR_INCOMPLETE");
  const ReviewModel = executor ? defaultReviewModel.createReviewModel(executor) : defaultReviewModel;
  const options = executor ? { acquireConnection, deliverNotifications: deliverNotifications || createReviewNotificationDelivery({notifyBatch: entries => AuditService.notifyBatch(entries, executor)}).deliverApprovedPostCommitNotifications } : {};
const approvalModel = require("../models/productionTempApprovalModel");
const { buildApprovalSelection, assertApprovalSelectionVisible, assertApprovalSelectionVersions } = require("../domain/productionTempApprovalSelection");
const { assertReviewBatchSize } = require("../utils/reviewBatchPolicy");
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

async function ensureLegacyMachineLines(targets, model = ReviewModel, resolverExecutor = executor) {
  const ReviewModel = model;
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
      const resolver = resolverExecutor ? createStandardResolver({query: async (sql, params = []) => (await resolverExecutor.query(sql, params))[0], cacheResults:false}) : createStandardResolver();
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
      const [insertResult] = await ReviewModel.insertLegacyMachineLine([Number(report.id),null,Number(machine.id),machine.machine_code, resolved.productStandardId || null,
         resolved.standardVersionId || null,resolved.machineStandardId || null,productCode,actualTime,standardOutput,
         resolved.standardTimeSeconds || null,resolved.source || "LEGACY",
         Number(report.tt_ok || 0),Number(report.tt_ng || 0),
         maxOutput,actualOutput,earnedStandardHours,"[]",1]);
      if (Number(insertResult?.affectedRows) !== 1) {
        const error = new Error(`Báo cáo #${report.id} đã thay đổi hoặc có dòng máy khác; không tự khôi phục dữ liệu`);
        error.status = 409;
        error.code = "LEGACY_MACHINE_LINE_REQUIRES_REVIEW";
        error.isPublic = true;
        throw error;
      }
    } catch (cause) {
      if (cause?.code === "LEGACY_MACHINE_LINE_REQUIRES_REVIEW") throw cause;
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
async function repairMachineLineReferences(targets, model = ReviewModel) {
  const ReviewModel = model;
  const ids = [...new Set((Array.isArray(targets) ? targets : [])
    .map((item) => typeof item === "object" ? item?.id : item)
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0))];
  if (!ids.length) return;
  await ReviewModel.repairMachineLineReferences(ids);
}

async function linkMatchingApprovedMachineEvents(targets, model = ReviewModel, sharedConnection = null) {
  const ReviewModel = model;
  const ids = (Array.isArray(targets) ? targets : [])
    .map((item) => typeof item === "object" ? item?.id : item).map(Number)
    .filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) return;
  const [lines] = await ReviewModel.findMachineLines(ids);
  // Every statement is one Worker subrequest, so candidate events are read once for the whole batch and
  // matched in memory (same rules as the former per-line queries: exact match first, then normalised
  // UPPER(TRIM()) match; exactly one match links, more than one is ambiguous), and all links are written
  // with a single UPDATE.
  // Use the canonical DATE conversion shared with report approval.
  const pending = [];
  for (const line of lines || []) {
    if (line.machine_event_id) continue;
    if (String(line.process_code || '').trim().toUpperCase() !== 'GC') continue;
    const machineCode = String(line.machine_code || line.machine_no || '').split(',')[0].trim();
    const productCode = String(line.product_code || line.product_name || '').split(",")[0].trim();
    if (!machineCode || !productCode) continue;
    pending.push({ line, machineCode, productCode, workDate: toDateKey(line.work_date), shift: String(line.shift || '').trim() });
  }
  if (!pending.length) return;

  const processIds = [...new Set(pending.map((p) => Number(p.line.process_id)))];
  const workDates = [...new Set(pending.map((p) => p.workDate))];
  const [candidateEvents] = await ReviewModel.findApprovedEvents(processIds, workDates);
  const norm = (value) => String(value ?? "").trim().toUpperCase();
  const links = [];
  for (const { line, machineCode, productCode, workDate, shift } of pending) {
    const sameSlot = (candidateEvents || []).filter((event) => Number(event.process_id) === Number(line.process_id) && toDateKey(event.work_date) === workDate);
    let events = sameSlot.filter((event) => event.machine_code === machineCode && event.product_code === productCode && event.shift === shift).slice(0, 2);
    if (!events.length) {
      events = sameSlot.filter((event) => norm(event.machine_code) === norm(machineCode) && norm(event.product_code) === norm(productCode) && norm(event.shift) === norm(shift)).slice(0, 2);
    }
    if (events.length === 1) {
      links.push({ lineId: Number(line.id), eventId: Number(events[0].id), machineId: Number(events[0].machine_id) || null, machineCode, productCode });
    } else if (events.length > 1) {
      const error = new Error(`Có nhiều production event đã duyệt trùng máy ${machineCode}, sản phẩm ${productCode}, ngày ${workDate}, ca ${shift}; không thể tự xác định event`);
      error.status = 409; error.code = 'AMBIGUOUS_MACHINE_EVENT'; error.isPublic = true; throw error;
    }
  }
  if (!links.length) return;
  // One UPDATE for all links; per-line values are picked with CASE on the line id.
  // The candidate read is advisory. Commit the guarded bulk UPDATE only if
  // every planned link was written; otherwise roll back even successful rows.
  if (sharedConnection) {
    const [writeResult] = await ReviewModel.linkMachineEvents(links);
    if (Number(writeResult?.affectedRows) !== links.length) {
      const error = new Error('Báo cáo hoặc liên kết máy đã thay đổi trong lúc chuẩn bị duyệt; vui lòng tải lại');
      error.status = 409;
      error.code = 'MACHINE_EVENT_LINK_STALE';
      error.isPublic = true;
      throw error;
    }
  } else {
    const connection = await (acquireConnection || getConnection)();
    let commitAttempted = false;
    let discardConnection = false;
    try {
      await beginTransaction(connection);
      const transactionalModel = defaultReviewModel.createReviewModel({
        get __ktcTransactionActive() { return connection.__ktcTransactionActive === true; },
        query: async (sql, params = []) => [await transactionQuery(connection, sql, params)],
      });
      const [writeResult] = await transactionalModel.linkMachineEvents(links);
      if (Number(writeResult?.affectedRows) !== links.length) {
        const error = new Error('Báo cáo hoặc liên kết máy đã thay đổi trong lúc chuẩn bị duyệt; vui lòng tải lại');
        error.status = 409;
        error.code = 'MACHINE_EVENT_LINK_STALE';
        error.isPublic = true;
        throw error;
      }
      commitAttempted = true;
      await commit(connection);
      invalidateDashboardCache();
    } catch (error) {
      if (commitAttempted) {
        discardConnection = true;
        const conflict = new Error('Không xác nhận được COMMIT liên kết máy; cần kiểm tra dữ liệu trước khi thử lại.');
        conflict.status = 409;
        conflict.code = 'MACHINE_EVENT_LINK_COMMIT_UNKNOWN';
        conflict.isPublic = true;
        conflict.cause = error;
        throw conflict;
      }
      if (connection.__ktcTransactionActive) {
        const rolledBack = await rollback(connection);
        if (!rolledBack?.ok) {
          discardConnection = true;
          const conflict = new Error('Không xác nhận được ROLLBACK liên kết máy; cần kiểm tra dữ liệu trước khi thử lại.');
          conflict.status = 409;
          conflict.code = 'MACHINE_EVENT_LINK_ROLLBACK_UNKNOWN';
          conflict.isPublic = true;
          conflict.cause = error;
          throw conflict;
        }
      }
      throw error;
    } finally {
      if ((discardConnection || connection.__ktcTransactionOutcomeUnknown) && typeof connection.destroy === 'function') connection.destroy();
      else connection.release();
    }
  }
  console.log(`[KTC] Auto-linked ${links.length} approved machine event(s) to temp machine lines`);
}

const approvalQueues = new Map();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isLockWaitTimeout = (error) => (
  [1205, 1213].includes(Number(error?.errno))
  || ['ER_LOCK_WAIT_TIMEOUT', 'ER_LOCK_DEADLOCK'].includes(String(error?.code || '').toUpperCase())
  || /lock wait timeout exceeded|deadlock found|error 1205|error 1213/i.test(String(error?.message || ''))
);

function approvalQueueIds(targets) {
  return [...new Set((Array.isArray(targets) ? targets : [])
    .map((item) => typeof item === "object" ? item?.id : item)
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0))]
    .sort((a, b) => a - b);
}

// Scope and version validation must precede every preapproval mutation.
async function assertPreapprovalSelection(connection, reportIds, expectedById, reviewerId, isAdmin) {
  const placeholders = reportIds.map(() => "?").join(",");
  const scopeJoin = isAdmin ? "" : "JOIN manager_processes mp ON mp.process_id = temp.process_id";
  const scopeWhere = isAdmin ? "" : "AND mp.manager_id = ?";
  const params = isAdmin ? reportIds : [...reportIds, reviewerId];
  const rows = await transactionQuery(connection,
    `SELECT DISTINCT temp.id, temp.updated_at
       FROM production_reports_temp temp
       JOIN workers w ON w.id=temp.worker_id
       ${scopeJoin}
      WHERE temp.id IN (${placeholders})
        AND temp.status IN ('pending','need_fix')
        ${scopeWhere}
      ORDER BY temp.id ASC`, params);
  assertApprovalSelectionVisible(rows, reportIds);
  assertApprovalSelectionVersions(rows, expectedById);
}

async function approveSelectedSerialized(targets, reviewerId, isAdmin) {
  // Validate the complete selection before opening a transaction or performing
  // legacy repairs. Invalid IDs/versions must never cause preapproval writes.
  assertReviewBatchSize(targets);
  const { reportIds, expectedById } = buildApprovalSelection(targets);
  // Serialize overlapping batches by individual report ID, not the full
  // batch key: [1,2] and [2,3] must not interleave in the same isolate.
  const queueIds = approvalQueueIds(targets);
  const predecessors = queueIds.map((id) => approvalQueues.get(id) || Promise.resolve());
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  for (const id of queueIds) approvalQueues.set(id, current);
  await Promise.all(predecessors);
  try {
    // Never return approved IDs before the model validates the reviewer's
    // process scope and expected versions. A prior success is not proof that
    // this caller is authorized to inspect or re-approve those reports.

    // All preapproval writes and approved-report writes use ONE database
    // transaction. The approval model supports an externally owned connection
    // and defers notifications through postCommitCallbacks.
    for (const delay of [0, 250, 750]) {
      if (delay) await sleep(delay);
      const connection = await (acquireConnection || getConnection)();
      const postCommitCallbacks = [];
      let commitAttempted = false;
      let discardConnection = false;
      try {
        await beginTransaction(connection);
        const transactionExecutor = {
          get __ktcTransactionActive() { return connection.__ktcTransactionActive === true; },
          query: async (sql, params = []) => [await transactionQuery(connection, sql, params)],
        };
        const transactionModel = defaultReviewModel.createReviewModel(transactionExecutor);
        await approvalStage("assertPreapprovalSelection", () => assertPreapprovalSelection(connection, reportIds, expectedById, reviewerId, isAdmin));
        await approvalStage("ensureLegacyMachineLines", () => ensureLegacyMachineLines(targets, transactionModel, transactionExecutor));
        await approvalStage("repairMachineLineReferences", () => repairMachineLineReferences(targets, transactionModel));
        await approvalStage("linkMatchingApprovedMachineEvents", () => linkMatchingApprovedMachineEvents(targets, transactionModel, connection));
        const result = await approvalModel.approveSelected(targets, reviewerId, isAdmin, {
          ...options, connection, postCommitCallbacks,
        });
        commitAttempted = true;
        await commit(connection);
      invalidateDashboardCache();
        // Notification failures after COMMIT are not approval failures and
        // must never trigger a retry of an already committed transaction.
        for (const callback of postCommitCallbacks) {
          try {
            await callback();
          } catch (notificationError) {
            console.error('[KTC] Approved post-commit notification failed', notificationError);
          }
        }
        return result;
      } catch (error) {
        // A failed COMMIT acknowledgment is ambiguous: the database may
        // already have committed. Never retry this batch automatically.
        if (commitAttempted) {
          discardConnection = true;
          const conflict = new Error('Chưa xác nhận được kết quả COMMIT; cần kiểm tra trạng thái báo cáo trước khi duyệt lại.');
          conflict.status = 409;
          conflict.code = 'APPROVAL_COMMIT_OUTCOME_UNKNOWN';
          conflict.isPublic = true;
          conflict.cause = error;
          throw conflict;
        }
        if (connection.__ktcTransactionActive) {
          const rolledBack = await rollback(connection);
          if (!rolledBack?.ok) {
            discardConnection = true;
            const conflict = new Error('Không xác nhận được ROLLBACK; cần kiểm tra trạng thái báo cáo trước khi duyệt lại.');
            conflict.status = 409;
            conflict.code = 'APPROVAL_ROLLBACK_UNCONFIRMED';
            conflict.isPublic = true;
            conflict.cause = error;
            throw conflict;
          }
        }
        if (!isLockWaitTimeout(error)) throw error;
      } finally {
        // Never return a connection with an unknown transaction state to
        // the pool: another request could inherit an open transaction.
        if ((discardConnection || connection.__ktcTransactionOutcomeUnknown) && typeof connection.destroy === 'function') connection.destroy();
        else connection.release();
      }
      // After confirmed rollback and release, retry through the model's
      // scoped, version-checked approval path; never infer success from
      // an unscoped approved-report lookup.
    }
    const error = new Error("Yêu cầu duyệt báo cáo đang bị yêu cầu khác xử lý. Vui lòng thử lại.");
    error.status = 409;
    error.code = "APPROVAL_CONCURRENT_CONFLICT";
    error.isPublic = true;
    throw error;
  } finally {
    release();
    for (const id of queueIds) {
      if (approvalQueues.get(id) === current) approvalQueues.delete(id);
    }
  }
}

return {
  ...approvalModel,
  async approveSelected(targets, reviewerId, isAdmin = false) {
    return approvalStage("approveSelectedSerialized", () => approveSelectedSerialized(targets, reviewerId, isAdmin));
  },
};
}
module.exports = { ...createReviewService(), createReviewService };
