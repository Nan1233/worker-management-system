'use strict';

function isRetryableDatabaseLockError(error) {
  const errno = Number(error?.errno);
  const code = String(error?.code || '').trim().toUpperCase();
  const message = String(error?.message || '');
  return errno === 1205 || errno === 1213
    || code === 'ER_LOCK_WAIT_TIMEOUT'
    || code === 'ER_LOCK_DEADLOCK'
    || /lock wait timeout exceeded|deadlock found when trying to get lock|error (?:1205|1213)/i.test(message);
}

async function runApprovalWithRetry({
  operation,
  recoverAlreadyApproved,
  delays = [0, 250, 750],
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  if (typeof operation !== 'function' || typeof recoverAlreadyApproved !== 'function') {
    throw new TypeError('Approval retry requires operation and recovery callbacks');
  }

  for (const delay of delays) {
    if (delay > 0) await sleep(delay);
    try {
      return await operation();
    } catch (error) {
      if (!isRetryableDatabaseLockError(error)) throw error;
      // The transaction wrapper must have rolled back before operation rejects.
      // Recover an already-committed approval before replaying the mutation.
      const recovered = await recoverAlreadyApproved();
      if (recovered) return recovered;
    }
  }

  const error = new Error('Yêu cầu duyệt báo cáo đang bị yêu cầu khác xử lý. Vui lòng thử lại.');
  error.status = 409;
  error.code = 'APPROVAL_CONCURRENT_CONFLICT';
  error.isPublic = true;
  throw error;
}

module.exports = { isRetryableDatabaseLockError, runApprovalWithRetry };
