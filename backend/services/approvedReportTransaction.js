'use strict';

// The caller supplies the pool so transaction ownership and mocked executors
// remain explicit. Keep the existing rollback failure and release semantics.
async function withApprovedReportTransaction(db, reportId, execute, { invalidateDashboard = false } = {}) {
  const connection = await db.promise().getConnection();
  let discard = false;
  let commitStarted = false;
  try {
    await connection.beginTransaction();
    const result = await execute(connection);
    commitStarted = true;
    await connection.commit();
    if (invalidateDashboard) require('./dashboardSummaryCache').invalidateDashboardCache();
    return result;
  } catch (error) {
    // A rejected COMMIT response cannot prove the server rolled back.
    // Preserve the original error and never replay this mutation automatically.
    if (commitStarted) error.commitOutcomeUnknown = true;
    try {
      await connection.rollback();
    } catch (rollbackError) {
      error.rollbackFailed = true;
      discard = true;
      // A failed rollback leaves the pooled SQL session in an unknown state.
      // mysql2 PromisePoolConnection.destroy() detaches the underlying session.
      // The HTTP adapter has no destroy method and discards its transaction handle.
      if (typeof connection.destroy === 'function') {
        try { await connection.destroy(); } catch (destroyError) {
          console.error('APPROVED_REPORT_CONNECTION_DISCARD_FAILED', destroyError?.code || destroyError?.message);
        }
      }
      console.error('APPROVED_REPORT_ROLLBACK_FAILED', {
        reportId: Number(reportId),
        originalCode: error?.code || null,
        rollbackCode: rollbackError?.code || null
      });
    }
    if (commitStarted && !discard && typeof connection.destroy === 'function') {
      discard = true;
      try { await connection.destroy(); } catch (destroyError) {
        console.error('APPROVED_REPORT_CONNECTION_DISCARD_FAILED', destroyError?.code || destroyError?.message);
      }
    }
    throw error;
  } finally {
    if (!discard || typeof connection.destroy !== 'function') {
      try { await connection.release(); } catch (releaseError) {
        console.error('APPROVED_REPORT_CONNECTION_RELEASE_FAILED', releaseError?.code || releaseError?.name);
        if (typeof connection.destroy === 'function') {
          try { await connection.destroy(); }
          catch (destroyError) { console.error('APPROVED_REPORT_CONNECTION_DISCARD_FAILED', destroyError?.code || destroyError?.name); }
        }
      }
    }
  }
}

module.exports = { withApprovedReportTransaction };
