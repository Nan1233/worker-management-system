const { toDateKey } = require("../utils/dateKey");
const AuditService = require("./auditService");
const { assertReviewBatchSize } = require("../utils/reviewBatchPolicy");
const { buildApprovalSelection, assertApprovalSelectionVersions } = require("../models/productionTempApprovalSelection");
const { query, getConnection, beginTransaction, commit, rollback } = require("../models/productionTempModelShared");

async function rejectSelectedTempReports(ids, reviewerId, reason, isAdmin = false) {
    assertReviewBatchSize(ids);
    const { reportIds, expectedById } = buildApprovalSelection(ids);
    const cleanReason = String(reason || "").trim();
    if (!reportIds.length) { const e = new Error("Danh sách báo cáo không hợp lệ"); e.status = 400; e.code = "INVALID_REJECT_SELECTION"; throw e; }
    if (!Number.isInteger(Number(reviewerId)) || Number(reviewerId) <= 0) { const e = new Error("Thông tin người xử lý không hợp lệ"); e.status = 401; e.code = "INVALID_REVIEWER"; throw e; }
    if (!cleanReason) { const e = new Error("Vui lòng nhập lý do từ chối"); e.status = 400; e.code = "REJECT_REASON_REQUIRED"; throw e; }

    const connection = await getConnection();
    const activities = [];
    const notifications = [];
    let response;
    try {
        await beginTransaction(connection);
        const placeholders = reportIds.map(() => "?").join(",");
        const scopeJoin = isAdmin ? "" : "JOIN manager_processes mp ON mp.process_id=temp.process_id";
        const scopeWhere = isAdmin ? "" : "AND mp.manager_id=?";
        const params = isAdmin ? [...reportIds] : [...reportIds, Number(reviewerId)];
        const rows = await query(connection, `
            SELECT DISTINCT temp.id,temp.worker_id,temp.process_id,temp.work_date,temp.shift,temp.product_name,temp.updated_at,w.user_id AS worker_user_id
            FROM production_reports_temp temp
            JOIN workers w ON w.id=temp.worker_id
            ${scopeJoin}
            WHERE temp.id IN (${placeholders})
              AND temp.status IN ('pending','need_fix')
              ${scopeWhere}
            ORDER BY temp.id ASC`, params);

        const eligibleIds = rows.map((row) => Number(row.id));
        const initiallySkipped = reportIds.filter((id) => !eligibleIds.includes(Number(id)));
        assertApprovalSelectionVersions(rows, expectedById);
        const rejectedRows = [];

        for (const row of rows) {
            const expected = expectedById.get(Number(row.id));
            const update = await query(connection, `
                UPDATE production_reports_temp
                   SET status='rejected', review_note=?, reviewed_by=?, updated_at=NOW()
                 WHERE id=? AND status IN ('pending','need_fix') ${expected ? "AND updated_at=?" : ""}`, [cleanReason, Number(reviewerId), Number(row.id), ...(expected ? [row.updated_at] : [])]);
            if (Number(update?.affectedRows || 0) !== 1) {
                if (expected) throw Object.assign(new Error("Báo cáo đã thay đổi. Hãy tải lại trước khi từ chối."), { status: 409, code: "TEMP_REPORT_VERSION_CONFLICT", isPublic: true });
                continue;
            }
            const snapshot = await AuditService.loadTempReportSnapshot(Number(row.id), connection);
            if (!snapshot) throw new Error("Không thể tạo snapshot báo cáo từ chối");
            await AuditService.createReportVersion({ reportType: "temp", reportId: Number(row.id), snapshot, reason: `Bị từ chối: ${cleanReason}`, userId: Number(reviewerId), returnVersionNo: false }, connection);
            rejectedRows.push(row);
        }

        const rejectedIds = rejectedRows.map((row) => Number(row.id));
        const rejectedSet = new Set(rejectedIds);
        const skippedIds = reportIds.filter((id) => !rejectedSet.has(Number(id)));

        for (const row of rejectedRows) {
            activities.push({
                userId: Number(reviewerId), action: "REPORT_REJECTED", entityType: "temp_report", entityId: Number(row.id),
                description: `Từ chối báo cáo #${row.id}: ${cleanReason}`,
                metadata: { worker_id: Number(row.worker_id), process_id: Number(row.process_id), work_date: row.work_date, shift: row.shift, reason: cleanReason }
            });
            if (row.worker_user_id) notifications.push({ userIds: [Number(row.worker_user_id)], payload: { type: "report_rejected", title: "Báo cáo đã bị từ chối", message: `Báo cáo ngày ${toDateKey(row.work_date)}, ca ${row.shift || "-"} bị từ chối: ${cleanReason}`, linkUrl: `/worker/history/${Number(row.id)}?source=temp`, entityType: "temp_report", entityId: Number(row.id) } });
        }

        if (activities.length) await AuditService.logActivities(activities, connection);
        await commit(connection);
        response = { count: rejectedIds.length, rejected_ids: rejectedIds, skipped_ids: skippedIds, requested_ids: reportIds, initially_skipped_ids: initiallySkipped, reason: cleanReason };
    } catch (error) {
        const result = await rollback(connection);
        if (result?.ok === false) { error.rollbackFailed = true; console.error("REJECT_ROLLBACK_FAILED", { code: result.error?.code || null }); }
        throw error;
    } finally {
        connection.release();
    }
    // Commit succeeded. Notification failure must not cause rollback or a false
    // failed-rejection response, and the pool must not be used before release.
    try { if (notifications.length) await AuditService.notifyBatch(notifications); }
    catch (e) { console.warn(`[KTC] Reject notification batch failed: ${e?.message || e}`); }
    return response;
}

module.exports = { rejectSelectedTempReports };