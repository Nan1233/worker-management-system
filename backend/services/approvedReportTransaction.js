'use strict';

// The caller supplies the pool so transaction ownership and mocked executors
// remain explicit. Keep the existing rollback failure and release semantics.
async function withApprovedReportTransaction(db, reportId, execute) {
  const connection = await db.promise().getConnection();
  let discard = false;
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
      discard = true;
      // A failed rollback leaves the pooled SQL session in an unknown state.
      // mysql2 PromisePoolConnection.destroy() detaches the underlying session.
      // The HTTP adapter has no destroy method and discards its transaction handle.
      if (typeof connection.destroy === 'function') {
        try { connection.destroy(); } catch (destroyError) {
          console.error('APPROVED_REPORT_CONNECTION_DISCARD_FAILED', destroyError?.code || destroyError?.message);
        }
      }
      console.error('APPROVED_REPORT_ROLLBACK_FAILED', {
        reportId: Number(reportId),
        originalCode: error?.code || null,
        rollbackCode: rollbackError?.code || null
      });
    }
    throw error;
  } finally {
    if (!discard || typeof connection.destroy !== 'function') {
      try { connection.release(); } catch (releaseError) {
        console.error('APPROVED_REPORT_CONNECTION_RELEASE_FAILED', releaseError?.code || releaseError?.message);
      }
    }
  }
}

module.exports = { withApprovedReportTransaction };
