'use strict';

const { normalizeTrainingPercent } = require('../utils/trainingPercent');

function httpTrainingError(message, code = 'TRAINING_SNAPSHOT_UNAVAILABLE', status = 422) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  error.isPublic = true;
  return error;
}

function normalizeSnapshot(value, defaultPercent = 100) {
  return normalizeTrainingPercent(value, defaultPercent);
}

function hasTrainingSnapshot(report = {}) {
  return report.training_percent_snapshot !== null
    && report.training_percent_snapshot !== undefined
    && String(report.training_percent_snapshot).trim() !== '';
}

function getReportTrainingSnapshot(report = {}, { allowLegacyTrainingField = false } = {}) {
  if (hasTrainingSnapshot(report)) return normalizeSnapshot(report.training_percent_snapshot);
  if (allowLegacyTrainingField && report.training_percent !== null && report.training_percent !== undefined && String(report.training_percent).trim() !== '') {
    return normalizeSnapshot(report.training_percent);
  }
  return null;
}

/**
 * Resolve the immutable training snapshot for a new report.
 *
 * Supported query boundaries:
 *  - query(sql, params): legacy/service callers
 *  - executor.query(sql, params): transactional create flow
 *
 * IMPORTANT: mysql2's callback-style connection.query() does NOT return a
 * Promise. The transactional create flow passes a mysql2 connection as
 * `executor`, so use executor.promise().query() when available. This keeps
 * the snapshot query on the same connection/transaction without triggering
 * the mysql2 "query that is not a promise" runtime error.
 */
async function resolveInitialTrainingSnapshot({ workerId, query, executor }) {
  const id = Number(workerId);
  if (!Number.isInteger(id) || id <= 0) {
    throw httpTrainingError('Không xác định được nhân viên để chụp % học việc', 'TRAINING_SNAPSHOT_WORKER_REQUIRED');
  }

  let runQuery = query;
  if (typeof runQuery !== 'function' && executor && typeof executor.query === 'function') {
    if (typeof executor.promise === 'function') {
      const promiseExecutor = executor.promise();
      runQuery = async (sql, params) => {
        const [rows] = await promiseExecutor.query(sql, params);
        return rows;
      };
    } else {
      runQuery = (sql, params) => new Promise((resolve, reject) => {
        executor.query(sql, params, (error, rows) => {
          if (error) return reject(error);
          resolve(rows);
        });
      });
    }
  }

  if (typeof runQuery !== 'function') {
    throw httpTrainingError('Không thể đọc thông tin % học việc', 'TRAINING_SNAPSHOT_QUERY_REQUIRED');
  }

  const rows = await runQuery(
    `SELECT training_percent FROM workers WHERE id = ? AND status = 'active' LIMIT 1`,
    [id]
  );
  if (!rows[0]) {
    throw httpTrainingError('Không tìm thấy thông tin nhân viên đang hoạt động', 'TRAINING_SNAPSHOT_WORKER_NOT_FOUND');
  }
  return normalizeSnapshot(rows[0].training_percent, 100);
}

/**
 * Excel-created reports may be backdated arbitrarily. The canonical workers
 * row has an ON UPDATE timestamp but no effective-dated training history.
 * For a past work date, accept the master only if it predates the entire
 * Vietnam work day; otherwise it cannot establish the historical rate.
 * A new report dated today uses the current authoritative worker value,
 * consistent with initial report creation. Never use client percentages.
 */
async function resolveExcelTrainingSnapshot({ workerId, workDate, query, now = new Date() }) {
  const id = Number(workerId);
  if (!Number.isSafeInteger(id) || id <= 0 || typeof query !== 'function') {
    throw httpTrainingError('Không thể xác định nguồn % học việc', 'TRAINING_SNAPSHOT_QUERY_REQUIRED');
  }
  const date = String(workDate ?? '').trim();
  const start = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date + 'T00:00:00+07:00') : NaN;
  const vnDay = value => new Date(value + 7 * 3600000).toISOString().slice(0, 10);
  const today = vnDay(now.getTime());
  if (!Number.isFinite(start) || vnDay(start) !== date || date > today) {
    throw httpTrainingError('Ngày báo cáo không hợp lệ', 'TRAINING_SNAPSHOT_WORK_DATE_INVALID');
  }
  const rows = await query(
    "SELECT training_percent, UNIX_TIMESTAMP(updated_at) AS updated_epoch FROM workers WHERE id=? AND status='active' LIMIT 1",
    [id]
  );
  const row = rows?.[0];
  const raw = row?.training_percent;
  const percent = raw == null || String(raw).trim() === '' ? NaN : Number(raw);
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw httpTrainingError('Không có % học việc hợp lệ để tạo báo cáo Excel', 'TRAINING_SNAPSHOT_UNAVAILABLE');
  }
  if (date < today) {
    const updated = row.updated_epoch == null || String(row.updated_epoch).trim() === '' ? NaN : Number(row.updated_epoch);
    if (!Number.isFinite(updated) || updated <= 0 || updated * 1000 > start) {
      throw httpTrainingError('Không có căn cứ % học việc tại ngày báo cáo; hồ sơ nhân viên đã thay đổi hoặc thiếu lịch sử', 'TRAINING_SNAPSHOT_HISTORY_REQUIRED');
    }
  }
  return percent;
}

function assertTrainingSnapshotAvailable(report = {}) {
  const value = getReportTrainingSnapshot(report);
  if (value === null) {
    throw httpTrainingError(
      'Báo cáo lịch sử chưa có snapshot % học việc; không thể tính lại KPI lịch sử một cách tin cậy',
      'TRAINING_SNAPSHOT_MISSING'
    );
  }
  return value;
}

module.exports = {
  normalizeSnapshot,
  hasTrainingSnapshot,
  getReportTrainingSnapshot,
  resolveInitialTrainingSnapshot,
  resolveExcelTrainingSnapshot,
  assertTrainingSnapshotAvailable
};
