'use strict';

// CVK uses process 30002; retain 60006 for historical reports.
const { normalizeNonProductWorkType } = require('../utils/logicalDuplicateReportIdentity');
// Pending/need_fix reports are preferred to approved reports.
// Load the database adapter only when using the production query path.
// Tests can inject an isolated query function without loading TiDB config.
function defaultQuery(sql, params) {
  const db = require('../config/db');
  return db.promise().query(sql, params);
}

async function findExistingCvkReport({ workerId, workDate, shift, workType }, queryTuple = defaultQuery) {
  if (!Number.isInteger(workerId) || workerId <= 0
      || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)
      || typeof shift !== 'string' || !shift.trim()
      || typeof workType !== 'string' || !workType.trim()) {
    return null;
  }

  // Historical CVK rows can store Xuất and Nhập separately, while the
  // canonical duplicate identity treats both as one Xuất nhập work type.
  const canonical = normalizeNonProductWorkType(workType);
  // Align historical shift matching with canonical logical duplicate identity.
  const normalizedShift = shift.trim().toUpperCase();
  const aliases = canonical === 'XUẤT NHẬP'
    ? ['XUẤT NHẬP','XUẤT','NHẬP','XUẤT/NHẬP','XUAT NHAP','XUAT','NHAP','XUAT/NHAP']
    : [workType.trim()];
  const params = [workerId, workDate, normalizedShift, ...aliases];
  const placeholders = aliases.map(() => '?').join(', ');
  const [tempRows] = await queryTuple(
    `SELECT id, status, work_date, shift, actual_time, deduction_time, total_time,
            machine_no, product_name, created_at, updated_at,
            'temp' AS report_type
       FROM production_reports_temp
      WHERE worker_id=? AND process_id IN (30002, 60006) AND work_date=? AND UPPER(TRIM(shift))=?
        AND UPPER(TRIM(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.work_type')), ''))) IN (${placeholders})
        AND status IN ('pending','need_fix')
      ORDER BY id DESC LIMIT 1`,
    params
  );
  if (tempRows?.[0]) return tempRows[0];

  const [approvedRows] = await queryTuple(
    `SELECT id, status, work_date, shift, actual_time, deduction_time, total_time,
            machine_no, product_name, created_at, updated_at,
            'approved' AS report_type
       FROM production_reports
      WHERE worker_id=? AND process_id IN (30002, 60006) AND work_date=? AND UPPER(TRIM(shift))=?
        AND UPPER(TRIM(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.work_type')), ''))) IN (${placeholders})
        AND status <> 'deleted'
      ORDER BY id DESC LIMIT 1`,
    params
  );
  return approvedRows?.[0] || null;
}

module.exports = { findExistingCvkReport };
