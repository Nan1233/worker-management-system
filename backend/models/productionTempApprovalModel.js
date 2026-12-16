const xlbv = require("../services/xlbvPersistence");
const {discardConnection}=require('../services/unsafeConnectionDiscard');
const { verifyApprovedMachineLineCopy } = require("../domain/approvedMachineLineIntegrity");
const AuditService = require("../services/auditService");
const { buildRejectedReportActivity, buildApprovedPostCommitActivities } = require("../domain/reviewAuditPayload");
const { buildRejectedReportNotification, buildApprovedPostCommitNotification, createReviewNotificationDelivery } = require("../services/reviewNotificationService");
const { deliverRejectedPostCommitNotifications, deliverApprovedPostCommitNotifications } = createReviewNotificationDelivery(AuditService);
const { buildLegacySnapshotDefects, buildLegacySnapshotDeductions, buildLegacyApprovedSnapshotPayload } = require("../domain/legacyApprovedSnapshot");
const {
  buildApprovalSelection,
  assertApprovalSelectionVisible,
  assertApprovalSelectionVersions,
} = require("../domain/productionTempApprovalSelection");
const { toDateKey } = require("../utils/dateKey");
const {
  query,
  getConnection,
  beginTransaction,
  commit,
  rollback,
} = require("./productionTempModelShared");
const { createStandardResolver } = require("../services/standardResolutionService");
const { createApprovalSnapshotValidator } = require("../services/productionTempApprovalSnapshotService");
const { validateApprovalSnapshot } = createApprovalSnapshotValidator({ getTempMachineLines });
const { serializeExtraData: serializeExtraDataValue } = require("../utils/serializeReportExtraData");

function serializeExtraData(value) {
  return serializeExtraDataValue(value);
}
const { createApprovedReportVersion } = require("../services/approvedVersionSnapshotService");
const { assertReviewBatchSize } = require("../utils/reviewBatchPolicy");
const { storedStandardSource } = require('../utils/standardSourceCode');



const APPROVAL_SLOW_QUERY_MS = 750;
// Staged until all CAN writers and the frontend interval contract are ready.
const { CAN_PARTICIPATION_WRITERS_READY, EP_PARTICIPATION_WRITERS_READY, participationReady } = require('../domain/canParticipationActivation');

function sqlForApprovalLog(sql) {
  return String(sql).replace(/\s+/g, " ").slice(0, 260);
}

async function qRows(executor, sql, params = []) {
  const started = Date.now();
  try {
    const result = await query(executor, sql, params);
    const elapsed = Date.now() - started;
    if (elapsed >= APPROVAL_SLOW_QUERY_MS) {
      console.warn(`[KTC][APPROVAL_QUERY] ms=${elapsed} sql=${sqlForApprovalLog(sql)}`);
    }
    return result;
  } catch (error) {
    console.error(
      `[KTC][APPROVAL_QUERY_ERROR] ms=${Date.now() - started} code=${error?.code || ""} sql=${sqlForApprovalLog(sql)} message=${String(error?.message || error).slice(0, 200)}`
    );
    throw error;
  }
}

// Preserve the database's defect order and attach only matching machine-line defects.
// Keep this mapping pure so approval snapshots can be regression-tested without a DB.
function attachMachineLineDefects(lines, defects) {
  const validLineIds = new Set(lines.map((line) => Number(line.id)));
  const byLine = new Map();
  for (const defect of defects) {
    const rawLineId = defect?.machine_line_id;
    const key = Number(rawLineId);
    if ((typeof rawLineId !== "number" && (typeof rawLineId !== "string" || !/^[0-9]+$/.test(rawLineId)))
      || !Number.isSafeInteger(key) || key <= 0 || !validLineIds.has(key)) {
      const error = new Error("Lỗi NG tham chiếu dòng máy tạm không hợp lệ; đã hủy duyệt để bảo vệ dữ liệu");
      error.status = 500;
      error.code = "TEMP_MACHINE_DEFECT_LINEAGE_MISMATCH";
      error.isPublic = true;
      throw error;
    }
    if (!byLine.has(key)) byLine.set(key, []);
    byLine.get(key).push(defect);
  }
  return lines.map((line) => ({ ...line, defects: byLine.get(Number(line.id)) || [] }));
}

function buildTempMachineLinesRead(tempReportId) {
  return {
    sql: `SELECT ml.*, m.max_workers_per_machine
       FROM production_temp_machine_lines ml
       LEFT JOIN machines m ON m.id=ml.machine_id
      WHERE ml.temp_report_id=?
      ORDER BY ml.sort_order ASC, ml.id ASC`,
    params: [Number(tempReportId)],
  };
}

async function getTempMachineLines(tempReportId, connection) {
  const { sql: lineSql, params: lineParams } = buildTempMachineLinesRead(tempReportId);
  const lines = await qRows(connection, lineSql, lineParams);
  if (!lines.length) return [];

  const { sql: defectSql, params: defectParams } = buildTempMachineLineDefectsQuery(lines);
  const defects = await qRows(connection, defectSql, defectParams);
  return attachMachineLineDefects(lines, defects);
}

// Build approved defect rows in machine-line order, preserving the legacy
// null/default conversions and each line's defect order.
function buildApprovedMachineDefectRows(tempLines, approvedLinesByInsertOrder) {
  const rows = [];
  tempLines.forEach((line, index) => {
    const approvedLineId = Number(approvedLinesByInsertOrder[index].id);
    for (const defect of line.defects || []) {
      rows.push([
        approvedLineId,
        defect.defect_type_id || null,
        defect.defect_code || null,
        defect.defect_name || null,
        defect.quantity || 0,
      ]);
    }
  });
  return rows;
}

// Keep the approved machine-line INSERT column order and legacy defaults stable.
function buildApprovedMachineLineValues(tempLines, approvedReportId) {
  return tempLines.flatMap((line) => [
    approvedReportId,
    line.machine_event_id || null,
    line.machine_id || null,
    line.machine_code,
    line.participation_start_at || null,
    line.participation_end_at || null,
    line.product_standard_id || null,
    line.standard_version_id || null,
    line.machine_standard_id || null,
    line.product_code,
    line.machine_time_hours,
    line.standard_output,
    line.standard_time_seconds || null,
    storedStandardSource(line.standard_source),
    line.ok_quantity,
    line.ng_quantity,
    line.maximum_output,
    line.deduction_time_hours || 0,
    serializeExtraData(line.deductions_json),
    line.counted_output || 0,
    line.earned_standard_hours || 0,
    serializeExtraData(line.defects_json),
    line.sort_order || 1,
  ]);
}

// Copies the temp machine lines (and their defects) into the approved report.
// Subrequest budget: one multi-row INSERT for all lines + one SELECT to learn the new ids (the caller
// reuses those rows for the legacy snapshot and the approved version) + one INSERT for all defects,
// instead of one INSERT per machine line.
async function copyMachineLinesToApproved(tempReportId, approvedReportId, connection, preloadedTempLines = null) {
  const tempLines = preloadedTempLines || await getTempMachineLines(tempReportId, connection);
  if (!tempLines.length) return { ids: [], rows: [] };

  const { sql: machineInsertSql, params: machineInsertParams } = buildApprovedMachineLinesInsert(tempLines, approvedReportId);
  await query(connection, machineInsertSql, machineInsertParams);

  const { sql: approvedLinesSql, params: approvedLinesParams } = buildApprovedMachineLinesRead(approvedReportId);
  const approvedRows = await qRows(connection, approvedLinesSql, approvedLinesParams);
  // AUTO_INCREMENT hands out ascending ids in row order inside one statement, so the n-th inserted row is the
  // n-th lowest id. Verify that assumption against machine_code/product_code and fail closed (rollback) if not.
  const byInsertOrder = verifyApprovedMachineLineCopy(approvedRows, tempLines, tempReportId, approvedReportId);

  const pendingDefects = buildApprovedMachineDefectRows(tempLines, byInsertOrder);

  if (pendingDefects.length) {
    const { sql: defectInsertSql, params: defectInsertParams } = buildApprovedMachineDefectsInsert(pendingDefects);
    await query(connection, defectInsertSql, defectInsertParams);
  }

  return { ids: byInsertOrder.map((row) => Number(row.id)), rows: approvedRows };
}

// Keep the approved v1 legacy snapshot payload stable for exports and audit history.
function buildLegacySnapshotDefectsRead(approvedReportId) {
  return {
    sql: `SELECT dt.defect_code, dt.defect_name, d.quantity
         FROM production_report_defects d
         LEFT JOIN defect_types dt ON dt.id=d.defect_type_id
        WHERE d.report_id=? ORDER BY d.id`,
    params: [approvedReportId],
  };
}

function buildLegacySnapshotDeductionsRead(approvedReportId) {
  return {
    sql: `SELECT dt.deduction_code, dt.deduction_name, d.hours
         FROM production_report_deductions d
         LEFT JOIN deduction_types dt ON dt.id=d.deduction_type_id
        WHERE d.report_id=? ORDER BY d.id`,
    params: [approvedReportId],
  };
}

function buildLegacySnapshotInsert(item, approvedReportId, reviewerId, snapshotData) {
  return {
    sql: `INSERT INTO production_report_snapshots
      (report_id,snapshot_type,standard_version_id,calculation_version,snapshot_data,created_by)
     VALUES(?,'approved',?,'v1',?,?)
     ON DUPLICATE KEY UPDATE
       snapshot_data=VALUES(snapshot_data),
       standard_version_id=VALUES(standard_version_id),
       created_by=VALUES(created_by),
       created_at=CURRENT_TIMESTAMP`,
    params: [approvedReportId, item.standard_version_id || null, snapshotData, reviewerId],
  };
}

async function readLegacySnapshotRows(connection, { sql, params }) {
  return qRows(connection, sql, params);
}

async function createLegacyApprovedSnapshot(item, approvedReportId, reviewerId, connection, preloaded = {}) {
  const preloadedMachineLines = preloaded.machineLines || null;
  // TiDB Serverless transaction connections must not run concurrent queries.
  // Keep these snapshot reads sequential on the same transaction connection.
  const snapshotDefects = preloaded.defects
    ? buildLegacySnapshotDefects(preloaded.defects)
    : await readLegacySnapshotRows(connection, buildLegacySnapshotDefectsRead(approvedReportId));
  const snapshotDeductions = preloaded.deductions
    ? buildLegacySnapshotDeductions(preloaded.deductions)
    : await readLegacySnapshotRows(connection, buildLegacySnapshotDeductionsRead(approvedReportId));
  const machineLines = Array.isArray(preloadedMachineLines)
    ? preloadedMachineLines
    : await readLegacySnapshotRows(connection, buildApprovedMachineLinesRead(approvedReportId));
  const snapshotData = JSON.stringify(buildLegacyApprovedSnapshotPayload(item, approvedReportId, snapshotDefects, snapshotDeductions, machineLines));
  const { sql: snapshotSql, params: snapshotParams } = buildLegacySnapshotInsert(item, approvedReportId, reviewerId, snapshotData);
  await query(connection, snapshotSql, snapshotParams);
}

// Preserve the positional values of the approved-report INSERT (approved_at remains NOW()).
function buildApprovedReportInsertValues(item, reviewerId) {
  return [
            item.id,item.worker_id,item.process_id,item.work_date,item.entry_date || item.work_date,item.shift,
            item.operation_type ?? null,item.operation_mode ?? null,item.machine_no,item.product_name,
            item.total_time,item.actual_time,item.deduction_time,item.standard_output,item.standard_version_id || null,
            item.machine_standard_id || null,item.training_percent_snapshot ?? null,
            item.actual_output,item.tt_ok,item.tt_ng,item.kqd_dap_lai,item.kqd_tuot,item.vo_do_long,item.xuoc_do_long,
            item.cong_gay,item.xoay,item.khong_dut,item.bavia_hut,item.ppcm,item.loi_cao_su,item.ng_kich_thuoc,
            item.cat_lem,item.note,serializeExtraData(item.extra_data),"approved",item.review_note,reviewerId,
  ];
}

// Keep rejection's optimistic version condition and positional SQL parameters paired.
function buildRejectedReportUpdate(row, expected, cleanReason, reviewerId) {
  const sql = expected
    ? `UPDATE production_reports_temp
                SET status='rejected',review_note=?,reviewed_by=?,updated_at=GREATEST(CURRENT_TIMESTAMP, DATE_ADD(updated_at, INTERVAL 1 SECOND))
              WHERE id=? AND status IN ('pending','need_fix') AND updated_at=?`
    : `UPDATE production_reports_temp
                SET status='rejected',review_note=?,reviewed_by=?,updated_at=GREATEST(CURRENT_TIMESTAMP, DATE_ADD(updated_at, INTERVAL 1 SECOND))
              WHERE id=? AND status IN ('pending','need_fix')`;
  const params = expected
    ? [cleanReason,reviewerId,row.id,expected]
    : [cleanReason,reviewerId,row.id];
  return { sql, params };
}

function buildRejectedReportVersion(row, rejectedSnapshot, cleanReason, reviewerId) {
  return {
    reportType:"temp",reportId:row.id,snapshot:rejectedSnapshot,
    reason:`Bị từ chối: ${cleanReason}`,userId:reviewerId,
  };
}

function getApprovedWorkDate(item) {
  return item.work_date instanceof Date
    ? `${item.work_date.getFullYear()}-${String(item.work_date.getMonth()+1).padStart(2,"0")}-${String(item.work_date.getDate()).padStart(2,"0")}`
    : String(item.work_date).slice(0,10);
}

function byApprovedTypeThenId(key) {
  return (a, b) => (Number(a[key] ?? -Infinity) - Number(b[key] ?? -Infinity)) || (Number(a.id) - Number(b.id));
}

function buildApprovedVersionPreloaded(machineLines, defects, deductions) {
  return {
    machineLines,
    defects: [...defects].sort(byApprovedTypeThenId("defect_type_id")).map((row) => ({ defect_type_id: row.defect_type_id, quantity: row.quantity })),
    deductions: [...deductions].sort(byApprovedTypeThenId("deduction_type_id")).map((row) => ({ deduction_type_id: row.deduction_type_id, hours: row.hours })),
  };
}

async function releaseReviewConnection(connection) {
  if (connection.__ktcReviewUnsafe) { await discardConnection(connection); return; }
  try { await connection.release(); }
  catch (releaseError) {
    console.error('[KTC][REVIEW_RELEASE_FAILED]', releaseError?.code || releaseError?.name);
    if (typeof connection.destroy === 'function') {
      await discardConnection(connection);
    }
  }
}

async function rollbackReviewTransaction(connection, error) {
  try {
    const rollbackResult = await rollback(connection);
    if (rollbackResult?.ok === false) {
      connection.__ktcReviewUnsafe = true;
      error.rollbackFailed = true;
      error.rollbackError = rollbackResult.error;
      console.error(`[KTC][APPROVAL_ROLLBACK_FAILED] ${rollbackResult.error?.message || rollbackResult.error}`);
    }
  } catch (rollbackError) {
    // Never replace the original approval/rejection failure with a rollback failure.
    connection.__ktcReviewUnsafe = true;
    error.rollbackFailed = true;
    error.rollbackError = rollbackError;
    console.error(`[KTC][APPROVAL_ROLLBACK_FAILED] ${rollbackError?.message || rollbackError}`);
  }
}

function createReviewTransitionConflictError(reportId, code) {
  const error = new Error(`Báo cáo #${reportId} đã được xử lý bởi người khác. Hãy tải lại danh sách rồi thử lại.`);
  error.status = 409;
  error.code = code;
  error.isPublic = true;
  return error;
}

function hasExactlyOneAffectedRow(result) {
  return Number(result?.affectedRows || 0) === 1;
}

function assertApprovedTempTransition(statusUpdate, item) {
  if (!hasExactlyOneAffectedRow(statusUpdate)) {
    throw createReviewTransitionConflictError(item.id, "APPROVAL_SELECTION_STALE");
  }
}

function buildApprovedTempSnapshotOptions(item, tempLinesCache) {
  return tempLinesCache.has(Number(item.id))
    ? { machineLines: tempLinesCache.get(Number(item.id)) }
    : null;
}

function buildApprovedTempReportVersion(item, approvedReportId, reviewerId, approvedTempSnapshot) {
  return {
    reportType:"temp",
    reportId:item.id,
    snapshot:approvedTempSnapshot,
    reason:`Được duyệt thành báo cáo chính thức #${approvedReportId}`,
    userId:reviewerId,
  };
}

function buildApprovalBatchResult(rows, approvedIds, dates) {
  return {
    count: rows.length,
    temp_ids: rows.map((row) => row.id),
    approved_ids: approvedIds,
    dates: [...dates],
  };
}

function assertRejectedTempTransition(updateResult, row) {
  if (!hasExactlyOneAffectedRow(updateResult)) {
    throw createReviewTransitionConflictError(row.id, "TEMP_REPORT_VERSION_CONFLICT");
  }
}

function buildRejectionBatchResult(rows) {
  return {count:rows.length,ids:rows.map((row)=>row.id)};
}

function buildApprovalScopeQuery(reportIds, reviewerId, isAdmin) {
  const placeholders = reportIds.map(() => "?").join(",");
  const scopeJoin = isAdmin ? "" : "LEFT JOIN manager_processes mp ON mp.process_id = temp.process_id";
  const scopeWhere = isAdmin ? "" : "AND mp.manager_id = ?";
  const params = isAdmin ? reportIds : [...reportIds, reviewerId];
  return {
    sql: `SELECT DISTINCT temp.*, w.user_id AS worker_user_id,
                (SELECT p.process_code FROM processes p WHERE p.id=temp.process_id LIMIT 1) AS process_code
           FROM production_reports_temp temp
           JOIN workers w ON w.id=temp.worker_id
           ${scopeJoin}
          WHERE temp.id IN (${placeholders})
            AND temp.status IN ('pending','need_fix')
            ${scopeWhere}
          ORDER BY temp.id ASC
          FOR UPDATE`,
    params,
  };
}

function buildRejectionScopeQuery(reportIds, reviewerId, isAdmin) {
  const placeholders = reportIds.map(() => "?").join(",");
  const scopeJoin = isAdmin ? "" : "JOIN manager_processes mp ON mp.process_id=temp.process_id";
  const scopeWhere = isAdmin ? "" : "AND mp.manager_id=?";
  const params = isAdmin ? [...reportIds] : [...reportIds,reviewerId];
  return {
    sql: `SELECT DISTINCT temp.id,temp.worker_id,temp.process_id,temp.work_date,temp.shift,temp.updated_at,
                w.user_id AS worker_user_id
           FROM production_reports_temp temp
           JOIN workers w ON w.id=temp.worker_id
           ${scopeJoin}
          WHERE temp.id IN (${placeholders})
            AND temp.status IN ('pending','need_fix')
            ${scopeWhere}
          ORDER BY temp.id ASC
          FOR UPDATE`,
    params,
  };
}

function buildTempMachineLineDefectsQuery(lines) {
  const ids = lines.map((line) => {
    const rawId = line?.id;
    const id = Number(rawId);
    if ((typeof rawId !== "number" && (typeof rawId !== "string" || !/^[0-9]+$/.test(rawId)))
      || !Number.isSafeInteger(id) || id <= 0) {
      const error = new Error("Dòng máy tạm có ID không hợp lệ; đã hủy duyệt để bảo vệ dữ liệu");
      error.status = 500;
      error.code = "TEMP_MACHINE_LINE_INVALID_ID";
      error.isPublic = true;
      throw error;
    }
    return id;
  });
  if (new Set(ids).size !== ids.length) {
    const error = new Error("Dòng máy tạm có ID trùng lặp; đã hủy duyệt để bảo vệ dữ liệu");
    error.status = 500;
    error.code = "TEMP_MACHINE_LINE_DUPLICATE_ID";
    error.isPublic = true;
    throw error;
  }
  return {
    sql: `SELECT *
       FROM production_temp_machine_defects
      WHERE machine_line_id IN (${ids.map(() => "?").join(",")})
      ORDER BY machine_line_id ASC, id ASC`,
    params: ids,
  };
}

function buildApprovedMachineDefectsInsert(pendingDefects) {
  return {
    sql: `INSERT INTO production_report_machine_defects
       (machine_line_id,defect_type_id,defect_code,defect_name,quantity)
       VALUES ${pendingDefects.map(() => "(?,?,?,?,?)").join(",")}`,
    params: pendingDefects.flat(),
  };
}

function buildApprovedMachineLinesInsert(tempLines, approvedReportId) {
  const columns = `report_id,machine_event_id,machine_id,machine_code,participation_start_at,participation_end_at,product_standard_id,standard_version_id,machine_standard_id,product_code,
        machine_time_hours,standard_output,standard_time_seconds,standard_source,ok_quantity,ng_quantity,
        maximum_output,deduction_time_hours,deductions_json,counted_output,earned_standard_hours,defects_json,sort_order`;
  const rowPlaceholder = `(${new Array(23).fill("?").join(",")})`;
  return {
    sql: `INSERT INTO production_report_machine_lines (${columns}) VALUES ${tempLines.map(() => rowPlaceholder).join(",")}`,
    params: buildApprovedMachineLineValues(tempLines, approvedReportId),
  };
}

function buildApprovedMachineLinesRead(approvedReportId) {
  return {
    sql: `SELECT * FROM production_report_machine_lines WHERE report_id=? ORDER BY sort_order ASC, id ASC`,
    params: [approvedReportId],
  };
}

function buildApprovedDetailCopyQuery(kind, approvedReportId, tempReportId) {
  if (kind === "defects") {
    return {
      sql: `INSERT INTO production_report_defects (report_id,defect_type_id,quantity)
           SELECT ?,defect_type_id,quantity FROM production_temp_defects WHERE temp_report_id=?`,
      params: [approvedReportId, tempReportId],
    };
  }
  if (kind === "deductions") {
    return {
      sql: `INSERT INTO production_report_deductions (report_id,deduction_type_id,hours)
           SELECT ?,deduction_type_id,hours FROM production_temp_deductions WHERE temp_report_id=?`,
      params: [approvedReportId, tempReportId],
    };
  }
  throw new Error("Unsupported approved detail kind");
}

function buildApprovedDetailReadQuery(kind, approvedReportId) {
  if (kind === "defects") {
    return {
      sql: `SELECT d.id, d.defect_type_id, dt.defect_code, dt.defect_name, d.quantity
             FROM production_report_defects d
             LEFT JOIN defect_types dt ON dt.id=d.defect_type_id
            WHERE d.report_id=? ORDER BY d.id`,
      params: [approvedReportId],
    };
  }
  if (kind === "deductions") {
    return {
      sql: `SELECT d.id, d.deduction_type_id, dt.deduction_code, dt.deduction_name, d.hours
             FROM production_report_deductions d
             LEFT JOIN deduction_types dt ON dt.id=d.deduction_type_id
            WHERE d.report_id=? ORDER BY d.id`,
      params: [approvedReportId],
    };
  }
  throw new Error("Unsupported approved detail kind");
}

function buildApprovedVersionRequest(item, approvedReportId, reviewerId, machineLines, defects, deductions) {
  return {
    reportId: approvedReportId,
    reason: `Tạo từ báo cáo tạm #${item.id}`,
    userId: reviewerId,
    preloaded: buildApprovedVersionPreloaded(machineLines, defects, deductions),
  };
}

function buildApprovedParentInsertQuery(item, reviewerId) {
  xlbv.validateStored(item);
  return {
    sql: `INSERT INTO production_reports
           (source_temp_id,worker_id,process_id,work_date,entry_date,shift,operation_type,operation_mode,machine_no,
            product_name,total_time,actual_time,deduction_time,standard_output,standard_version_id,machine_standard_id,
            training_percent_snapshot,actual_output,tt_ok,tt_ng,kqd_dap_lai,kqd_tuot,
            vo_do_long,xuoc_do_long,cong_gay,xoay,khong_dut,bavia_hut,ppcm,loi_cao_su,ng_kich_thuoc,cat_lem,note,
            extra_data,status,review_note,reviewed_by,approved_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW())`,
    params: buildApprovedReportInsertValues(item, reviewerId),
  };
}

function buildApprovedTempTransitionQuery(item, reviewerId) {
  return {
    sql: `UPDATE production_reports_temp
              SET status='approved',reviewed_by=?,approved_at=NOW(),updated_at=GREATEST(CURRENT_TIMESTAMP, DATE_ADD(updated_at, INTERVAL 1 SECOND))
            WHERE id=? AND status IN ('pending','need_fix') AND updated_at=?`,
    params: [reviewerId, item.id, item.updated_at],
  };
}

async function copyApprovedReportDetails(connection, approvedReportId, tempReportId) {
  const { sql: defectsCopySql, params: defectsCopyParams } = buildApprovedDetailCopyQuery("defects", approvedReportId, tempReportId);
  await query(connection, defectsCopySql, defectsCopyParams);
  const { sql: deductionsCopySql, params: deductionsCopyParams } = buildApprovedDetailCopyQuery("deductions", approvedReportId, tempReportId);
  await query(connection, deductionsCopySql, deductionsCopyParams);
  // Sequential reads share the same TiDB transaction connection and serve both snapshot formats.
  const { sql: defectsReadSql, params: defectsReadParams } = buildApprovedDetailReadQuery("defects", approvedReportId);
  const approvedDefects = await qRows(connection, defectsReadSql, defectsReadParams);
  const { sql: deductionsReadSql, params: deductionsReadParams } = buildApprovedDetailReadQuery("deductions", approvedReportId);
  const approvedDeductions = await qRows(connection, deductionsReadSql, deductionsReadParams);
  return { approvedDefects, approvedDeductions };
}

async function recordApprovedTempVersion(item, approvedReportId, reviewerId, connection, tempLinesCache) {
  const approvedTempSnapshot = await AuditService.loadTempReportSnapshot(
    item.id,
    connection,
    buildApprovedTempSnapshotOptions(item, tempLinesCache),
  );
  if (approvedTempSnapshot) {
    await AuditService.createReportVersion({ ...buildApprovedTempReportVersion(item, approvedReportId, reviewerId, approvedTempSnapshot), returnVersionNo: false }, connection);
  }
}

async function recordRejectedTempVersion(row, cleanReason, reviewerId, connection) {
  const rejectedSnapshot = await AuditService.loadTempReportSnapshot(row.id, connection);
  if (rejectedSnapshot) {
    await AuditService.createReportVersion({ ...buildRejectedReportVersion(row, rejectedSnapshot, cleanReason, reviewerId), returnVersionNo: false }, connection);
  }
}

// GC approvals retain the same worker/machine admission locks as submissions.
// Acquire all worker and machine master locks in sorted order before checking
// any batch member. The status transition removes its pending occupancy before
// the next member is checked on the same connection.
const isGcMachineApproval=item=>String(item.process_code??'').trim().toUpperCase()==='GC'&&String(item.operation_mode??'').trim().toUpperCase()==='MACHINE';
async function lockGcApprovalBatch(connection,rows,cache) {
  const gc=rows.filter(isGcMachineApproval);
  if(!gc.length)return;
  const workers=[...new Set(gc.map(item=>Number(item.worker_id)))].sort((a,b)=>a-b);
  await query(connection,`SELECT id FROM workers WHERE id IN (${workers.map(()=>'?').join(',')}) ORDER BY id FOR UPDATE`,workers);
  const scopes=new Map(),ids=new Set(),codes=new Set();
  for(const item of gc){
    const lines=await getTempMachineLines(item.id,connection);
    cache.set(Number(item.id),lines);
    const date=toDateKey(item.work_date),shift=String(item.shift??'').trim().toUpperCase();
    if(!date||!['A','B','C','D'].includes(shift)||!lines.length)throw Object.assign(new Error('GC: thiếu phạm vi máy khi duyệt'),{status:422,code:'GC_SCOPE_INVALID',isPublic:true});
    const key=JSON.stringify([Number(item.process_id),date,shift]);
    if(!scopes.has(key))scopes.set(key,{processId:item.process_id,date,shift,lines:[]});
    scopes.get(key).lines.push(...lines);
    for(const line of lines){if(Number(line.machine_id)>0)ids.add(Number(line.machine_id));codes.add(String(line.machine_code??'').trim().toUpperCase());}
  }
  const machineIds=[...ids].sort((a,b)=>a-b),machineCodes=[...codes].filter(Boolean).sort();
  if(machineCodes.length){
    const idClause=machineIds.length?`id IN (${machineIds.map(()=>'?').join(',')}) OR `:'';
    await query(connection,`SELECT id FROM machines WHERE process_id=1 AND (${idClause}UPPER(TRIM(machine_code)) IN (${machineCodes.map(()=>'?').join(',')})) ORDER BY id FOR UPDATE`,[...machineIds,...machineCodes]);
  }
  for(const [,scope] of [...scopes].sort(([a],[b])=>a.localeCompare(b)))
    await require('./productionTempCreateModel').lockMachineCapacityKeys(scope.processId,scope.date,scope.shift,scope.lines,connection);
}
async function checkGcApprovalCapacity(connection,item,machineLines) {
  const linked=await query(connection,"SELECT id FROM production_reports WHERE source_temp_id=? AND status<>'deleted' FOR UPDATE",[item.id]);
  if(linked.length)throw createReviewTransitionConflictError(item.id,'APPROVAL_SELECTION_STALE');
  const result=await require('../domain/factoryMachineRuleService').validateMachineWorkerCapacityLocked({
    executor:connection,processCode:'GC',processId:item.process_id,workerId:item.worker_id,
    workDate:toDateKey(item.work_date),shift:item.shift,machineLines,excludeTempReportId:item.id
  });
  if(!result.valid)throw Object.assign(new Error('GC: vượt giới hạn máy hoặc tổng thời lượng khi duyệt'),{status:422,code:'MACHINE_WORKER_LIMIT_EXCEEDED',isPublic:true,details:result.errors});
}

module.exports = {
  async approveSelected(targets, reviewerId, isAdmin = false, options = {}) {
    assertReviewBatchSize(targets);
    const { reportIds, expectedById } = buildApprovalSelection(targets);
    const connection = options.connection || await getConnection();
    const ownsTransaction = !options.connection;
    const postCommitNotifications = [];
    const postCommitActivities = [];
    const approvedIds = [];
    const dates = new Set();
    let result;

    try {
      if (ownsTransaction) await beginTransaction(connection);
      const { sql: selectionSql, params: selectionParams } = buildApprovalScopeQuery(reportIds, reviewerId, isAdmin);
      const gcObserved=(await query(connection,selectionSql.replace(/\s+FOR UPDATE\s*$/,''),selectionParams)).filter(isGcMachineApproval);
      const gcWorkers=[...new Set(gcObserved.map(row=>Number(row.worker_id)))].sort((a,b)=>a-b);
      if(gcWorkers.length)await query(connection,`SELECT id FROM workers WHERE id IN (${gcWorkers.map(()=>'?').join(',')}) ORDER BY id FOR UPDATE`,gcWorkers);
      const canApprovalScopes = new Map();
      if (CAN_PARTICIPATION_WRITERS_READY || EP_PARTICIPATION_WRITERS_READY) {
        const {canIdentityKeys} = require('../domain/canCapacityTransaction');
        const observed = await query(connection, selectionSql.replace(/\s+FOR UPDATE\s*$/, ''), selectionParams);
        assertApprovalSelectionVisible(observed, reportIds);
        assertApprovalSelectionVersions(observed, expectedById);
        const scopes = [];
        for (const item of observed) {
          if (!participationReady(item.process_id,item.process_code)) continue;
          const machineLines = await getTempMachineLines(item.id, connection);
          const scope = {workerId:item.worker_id,machineLines,identityOnly:true};
          const keys = canIdentityKeys(scope);
          scopes.push(scope);
          canApprovalScopes.set(Number(item.id), {item,keys});
        }
        if (scopes.length) await require('./productionTempCreateModel').lockCanParticipationKeys(scopes,connection);
      }
      const rows = await query(connection, selectionSql, selectionParams);
      assertApprovalSelectionVisible(rows, reportIds);
      assertApprovalSelectionVersions(rows, expectedById);
      for(const row of rows.filter(isGcMachineApproval)){
        const observed=gcObserved.find(item=>Number(item.id)===Number(row.id));
        if(!observed||Number(observed.worker_id)!==Number(row.worker_id)||String(observed.updated_at)!==String(row.updated_at))
          throw createReviewTransitionConflictError(row.id,'APPROVAL_SELECTION_STALE');
      }
      if (CAN_PARTICIPATION_WRITERS_READY || EP_PARTICIPATION_WRITERS_READY) {
        for (const item of rows) {
          const observed = canApprovalScopes.get(Number(item.id))?.item;
          if (!observed && !participationReady(item.process_id,item.process_code)) continue;
          if (!observed || ['worker_id','process_id','work_date','shift','status','machine_no','operation_mode'].some(key=>String(item[key])!==String(observed[key])) ||
              new Date(item.updated_at).getTime()!==new Date(observed.updated_at).getTime()) {
            throw createReviewTransitionConflictError(item.id,'APPROVAL_SELECTION_STALE');
          }
        }
      }

      const standardResolver = createStandardResolver({
        query: (sql, params = []) => qRows(connection, sql, params),
      });

      const tempLinesCache = new Map();
      await lockGcApprovalBatch(connection,rows,tempLinesCache);
      for (const item of rows) {
        await validateApprovalSnapshot(item, connection, standardResolver, tempLinesCache);
        if(isGcMachineApproval(item))await checkGcApprovalCapacity(connection,item,tempLinesCache.get(Number(item.id))||[]);
        if (canApprovalScopes.has(Number(item.id))) {
          const {canIdentityKeys,checkCanCapacity} = require('../domain/canCapacityTransaction');
          const machineLines = tempLinesCache.get(Number(item.id)) || [];
          const scope = {processId:item.process_id,workerId:item.worker_id,machineLines,workDate:item.work_date,shift:item.shift,totalTime:item.total_time,actualTime:item.actual_time,deductionTime:item.deduction_time,excludeTempReportId:item.id};
          const keys = canApprovalScopes.get(Number(item.id)).keys;
          if (machineLines.length !== 1 || canIdentityKeys(scope).some(key=>!keys.includes(key))) {
            throw Object.assign(new Error('CAN/EP: phạm vi khóa không hợp lệ trước khi duyệt'),{status:422,code:'CAN_CAPACITY_SCOPE_INVALID',isPublic:true});
          }
          // A pending report with an existing approved counterpart is a
          // corrupted transition, not an exemption from occupancy checks.
          const linked = await query(connection,'SELECT id FROM production_reports WHERE source_temp_id=? AND status<>\'deleted\' FOR UPDATE',[item.id]);
          if (linked.length) throw createReviewTransitionConflictError(item.id,'APPROVAL_SELECTION_STALE');
          const capacity = await checkCanCapacity({...scope,query:(sql,params)=>query(connection,sql,params)});
          if (!capacity.valid) throw Object.assign(new Error('CAN/EP: thời lượng hoặc khoảng tham gia không hợp lệ'),{status:422,code:'MACHINE_WORKER_LIMIT_EXCEEDED',isPublic:true,details:capacity.errors});
        }

        const { sql: parentInsertSql, params: parentInsertParams } = buildApprovedParentInsertQuery(item, reviewerId);
        const insertResult = await query(connection, parentInsertSql, parentInsertParams);
        const approvedReportId = Number(insertResult.insertId);
        if (!Number.isSafeInteger(approvedReportId) || approvedReportId <= 0) {
          const error = new Error(`Không xác nhận được ID báo cáo đã duyệt cho báo cáo tạm #${item.id}; đã hủy duyệt để bảo vệ dữ liệu`);
          error.status = 500;
          error.code = "APPROVED_PARENT_INSERT_ID_INVALID";
          error.isPublic = true;
          throw error;
        }
        approvedIds.push(approvedReportId);

        const workDate = getApprovedWorkDate(item);
        dates.add(workDate);

        const { approvedDefects, approvedDeductions } = await copyApprovedReportDetails(connection, approvedReportId, item.id);
        const copied = await copyMachineLinesToApproved(item.id, approvedReportId, connection, tempLinesCache.get(Number(item.id)) || null);
        // Without machine lines nothing was inserted, so an empty array is the correct "just read" result.
        const approvedMachineLines = copied.rows;
        await createLegacyApprovedSnapshot(item, approvedReportId, reviewerId, connection, {
          machineLines: approvedMachineLines,
          defects: approvedDefects,
          deductions: approvedDeductions,
        });
        await createApprovedReportVersion(
          { ...buildApprovedVersionRequest(item, approvedReportId, reviewerId, approvedMachineLines, approvedDefects, approvedDeductions), returnVersionNo: false },
          connection,
        );

        postCommitActivities.push(...buildApprovedPostCommitActivities(item, approvedReportId, reviewerId));

        // The final temp transition must succeed before committing the
        // approved report, copied lines, snapshots and audit records.
        // A lost status race must roll back the entire transaction.
        const { sql: statusSql, params: statusParams } = buildApprovedTempTransitionQuery(item, reviewerId);
        const statusUpdate = await query(connection, statusSql, statusParams);
        assertApprovedTempTransition(statusUpdate, item);

        await recordApprovedTempVersion(item, approvedReportId, reviewerId, connection, tempLinesCache);
        // No later report consumes this report's cached machine lines.
        tempLinesCache.delete(Number(item.id));

        postCommitNotifications.push(buildApprovedPostCommitNotification(item, approvedReportId, workDate));
      }

      await AuditService.logActivities(postCommitActivities, connection);
      if (ownsTransaction) {
        await commit(connection);
      } else if (Array.isArray(options.postCommitCallbacks)) {
        options.postCommitCallbacks.push(() => deliverApprovedPostCommitNotifications(postCommitNotifications));
      } else {
        throw new Error('Shared approval transaction requires postCommitCallbacks');
      }
      result = buildApprovalBatchResult(rows, approvedIds, dates);
    } catch (error) {
      if (ownsTransaction) await rollbackReviewTransaction(connection, error);
      throw error;
    } finally {
      if (ownsTransaction) await releaseReviewConnection(connection);
    }
    // Notification delivery uses the pool, not the committed transaction.
    // Return its connection first to avoid pool starvation under concurrent review.
    if (ownsTransaction) await deliverApprovedPostCommitNotifications(postCommitNotifications);
    return result;
  },

  async rejectSelected(targets, reviewerId, reason, isAdmin = false) {
    assertReviewBatchSize(targets);
    const { reportIds, expectedById } = buildApprovalSelection(targets);
    const cleanReason = String(reason || "").trim();
    if (!cleanReason) throw new Error("Vui lòng nhập lý do từ chối");

    const connection = await getConnection();
    const postCommitNotifications = [];
    let result;
    try {
      await beginTransaction(connection);
      const { sql: selectionSql, params: selectionParams } = buildRejectionScopeQuery(reportIds, reviewerId, isAdmin);
      const rows = await query(connection, selectionSql, selectionParams);
      assertApprovalSelectionVisible(rows, reportIds);
      assertApprovalSelectionVersions(rows, expectedById);
      for (const row of rows) {
        const expected = expectedById.get(Number(row.id));
        const { sql: updateSql, params: updateParams } = buildRejectedReportUpdate(row, expected, cleanReason, reviewerId);
        const updateResult = await query(connection,updateSql,updateParams);
        assertRejectedTempTransition(updateResult, row);
        await recordRejectedTempVersion(row, cleanReason, reviewerId, connection);
        await AuditService.logActivity(buildRejectedReportActivity(row, cleanReason, reviewerId), connection);
        postCommitNotifications.push(buildRejectedReportNotification(row, cleanReason));
      }
      await commit(connection);
      result = buildRejectionBatchResult(rows);
    } catch (error) {
      await rollbackReviewTransaction(connection, error);
      throw error;
    } finally {
      await releaseReviewConnection(connection);
    }
    await deliverRejectedPostCommitNotifications(postCommitNotifications);
    return result;
  },
};
