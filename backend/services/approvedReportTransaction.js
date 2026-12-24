'use strict';
const { invalidateDashboardCache } = require('./dashboardSummaryCache');

// The caller supplies the pool so transaction ownership remains explicit.
async function withApprovedReportTransaction(db, reportId, execute) {
  const connection = await db.promise().getConnection();
  let commitAttempted = false;
  let discardConnection = false;
  try {
    await connection.beginTransaction();
    const result = await execute(connection);
    commitAttempted = true;
    await connection.commit();
    invalidateDashboardCache();
    return result;
  } catch (error) {
    if (commitAttempted) {
      discardConnection = true;
      const conflict = new Error('Chưa xác nhận được kết quả COMMIT; cần kiểm tra trạng thái báo cáo trước khi thử lại.');
      conflict.status = 409;
      conflict.code = 'APPROVED_REPORT_COMMIT_OUTCOME_UNKNOWN';
      conflict.isPublic = true;
      conflict.cause = error;
      throw conflict;
    }
    try {
      await connection.rollback();
    } catch (rollbackError) {
      discardConnection = true;
      error.rollbackFailed = true;
      console.error('APPROVED_REPORT_ROLLBACK_FAILED', {
        reportId: Number(reportId),
        originalCode: error?.code || null,
        rollbackCode: rollbackError?.code || null
      });
      const conflict = new Error('Không xác nhận được ROLLBACK; cần kiểm tra trạng thái báo cáo trước khi thử lại.');
      conflict.status = 409;
      conflict.code = 'APPROVED_REPORT_ROLLBACK_UNCONFIRMED';
      conflict.isPublic = true;
      conflict.rollbackFailed = true;
      conflict.cause = error;
      throw conflict;
    }
    throw error;
  } finally {
    if (discardConnection || connection.__ktcTransactionOutcomeUnknown) {
      if (typeof connection.destroy === 'function') connection.destroy();
    } else {
      connection.release();
    }
  }
}

module.exports = { withApprovedReportTransaction };
