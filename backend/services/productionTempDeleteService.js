const { getConnection, beginTransaction, commit, rollback } = require("../models/productionTempModelShared");
const DeleteModel = require("../models/productionTempDeleteModel");
const AuditService = require("../services/auditService");

function deletionError(status, code, message) {
    return Object.assign(new Error(message), { status, code, isPublic: true });
}

async function deleteTempReport(id, userId, isAdmin, reason, meta = {}, expectedUpdatedAt = null) {
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(userId) || userId <= 0) {
        throw deletionError(422, "INVALID_DELETE_TARGET", "Thông tin xóa báo cáo không hợp lệ");
    }
    const cleanReason = String(reason || "").trim().slice(0, 500);
    if (!cleanReason) throw deletionError(422, "DELETE_REASON_REQUIRED", "Vui lòng nhập lý do xóa báo cáo");
    const connection = await getConnection();
    try {
        await beginTransaction(connection);
        const rows = await DeleteModel.lockReport(connection, id);
        const row = rows[0];
        if (!row) throw deletionError(404, "REPORT_NOT_FOUND", "Không tìm thấy báo cáo");
        if (!isAdmin) {
            const scope = await DeleteModel.findManagerScope(connection, userId, row.process_id);
            if (!scope.length) throw deletionError(403, "PROCESS_SCOPE_FORBIDDEN", "Công đoạn ngoài phạm vi phụ trách");
        }
        if (!["pending", "need_fix", "rejected"].includes(String(row.status))) {
            throw deletionError(409, "TEMP_REPORT_STATUS_NOT_DELETABLE", "Báo cáo không còn ở trạng thái được phép xóa");
        }
        if (expectedUpdatedAt != null && expectedUpdatedAt !== "" &&
            (!Number.isFinite(new Date(expectedUpdatedAt).getTime()) || new Date(expectedUpdatedAt).getTime() !== new Date(row.updated_at).getTime())) {
            throw deletionError(409, "TEMP_REPORT_VERSION_CONFLICT", "Báo cáo đã thay đổi. Vui lòng tải lại trước khi xóa");
        }
        const snapshot = await AuditService.loadTempReportSnapshot(id, connection, { report: row });
        if (!snapshot) throw deletionError(409, "REPORT_SNAPSHOT_MISSING", "Không thể lưu dữ liệu gốc trước khi xóa");
        await AuditService.createReportVersion({ reportType: "temp", reportId: id, snapshot, reason: "Trước khi xóa: " + cleanReason, userId, returnVersionNo: false }, connection);
        const updated = await DeleteModel.markDeleted(connection, "Đã xóa: " + cleanReason, userId, id, row.status, row.updated_at);
        if (Number(updated?.affectedRows) !== 1) throw deletionError(409, "TEMP_REPORT_VERSION_CONFLICT", "Báo cáo đã thay đổi. Vui lòng tải lại trước khi xóa");
        await AuditService.logActivity({ userId, action: "REPORT_DELETED", entityType: "temp_report", entityId: id, description: "Xóa mềm báo cáo tạm", metadata: { reason: cleanReason, previous_status: row.status, process_id: row.process_id, work_date: row.work_date }, req: { ip: meta.ipAddress, headers: { "user-agent": meta.userAgent } } }, connection);
        await commit(connection);
        return { id, status: "deleted" };
    } catch (error) {
        const result = await rollback(connection);
        if (result?.ok === false) {
            error.rollbackFailed = true;
            console.error("TEMP_DELETE_ROLLBACK_FAILED", { reportId: id, code: result.error?.code || null });
        }
        throw error;
    } finally {
        try {
            await connection.release();
        } catch (releaseError) {
            console.error("TEMP_DELETE_RELEASE_FAILED", releaseError?.code || releaseError?.name);
            if (typeof connection.destroy === "function") {
                try { await connection.destroy(); }
                catch (destroyError) { console.error("TEMP_DELETE_DISCARD_FAILED", destroyError?.code || destroyError?.name); }
            }
        }
    }
}

module.exports = { deleteTempReport };
