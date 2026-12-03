'use strict';

// The caller supplies the pool so transaction ownership and mocked executors
// remain explicit. Keep the existing rollback failure and release semantics.
async function withApprovedReportTransaction(db, reportId, execute) {
  const connection = await db.promise().getConnection();
  try {
    await connection.beginTransaction();
    const result = await execute(connection);
    await connection.commit();
    return result;
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      error.rollbackFailed = true;
      console.error('APPROVED_REPORT_ROLLBACK_FAILED', {
        reportId: Number(reportId),
        originalCode: error?.code || null,
        rollbackCode: rollbackError?.code || null
      });
    }
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = { withApprovedReportTransaction };
