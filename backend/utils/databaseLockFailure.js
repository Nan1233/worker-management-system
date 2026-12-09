'use strict';

function classifyDatabaseLockFailure(error) {
  const errno = Number(error?.errno);
  const code = String(error?.code || '').trim().toUpperCase();
  const message = String(error?.message || '');

  if (errno === 1213 || code === 'ER_LOCK_DEADLOCK'
      || /deadlock found when trying to get lock|error 1213/i.test(message)) {
    return {
      code: 'DB_TRANSACTION_DEADLOCK',
      message: 'Giao dịch bị hủy do xung đột khóa với thao tác khác. Chưa lưu thay đổi; vui lòng tải lại báo cáo để kiểm tra rồi thử lại.',
    };
  }
  if (errno === 1205 || code === 'ER_LOCK_WAIT_TIMEOUT'
      || /lock wait timeout exceeded|error 1205/i.test(message)) {
    return {
      code: 'DB_LOCK_WAIT_TIMEOUT',
      message: 'Báo cáo đang được thao tác bởi người khác nên hết thời gian chờ khóa. Giao dịch đã được hủy; vui lòng tải lại báo cáo rồi thử lại.',
    };
  }
  return null;
}

module.exports = { classifyDatabaseLockFailure };
