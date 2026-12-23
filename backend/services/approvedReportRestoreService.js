'use strict';

// Dependencies are supplied by the edit facade to preserve one concurrency
// guard and avoid capturing a second pool or stale test doubles.
function createApprovedReportRestoreService({
  db, withApprovedReportTransaction, approvedReportData, AuditService,
  assertProcessScope, hasPermission, createApprovedReportVersion,
  parseSnapshotJson, loadApprovedAggregateSnapshot, validateApprovedVersionSnapshot,
  assertApprovedVersionSnapshotSafe, approvedSnapshotsEqual, REPORT_FIELDS,
  MACHINE_LINE_FIELDS, timestampsEqual, httpError
}) {
  function normalizeVersionSnapshot(value) {
    const parsed = parseSnapshotJson(value);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.report && typeof parsed.report === 'object') {
      return {
        ...parsed.report,
        product_name: parsed.report.product_name ?? parsed.report.product_code ?? null,
        defects: Array.isArray(parsed.defects) ? parsed.defects : [],
        deductions: Array.isArray(parsed.deductions) ? parsed.deductions : []
      };
    }
    return {
      ...parsed,
      product_name: parsed.product_name ?? parsed.product_code ?? null,
      defects: Array.isArray(parsed.defects) ? parsed.defects : [],
      deductions: Array.isArray(parsed.deductions) ? parsed.deductions : []
    };
  }

  function normalizeDateValue(value) {
    if (value === null || value === undefined || value === '') return null;
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return String(value).slice(0, 10);
  }

  function dbJson(value) {
    if (value === null || value === undefined || value === '') return null;
    return typeof value === 'string' ? value : JSON.stringify(value);
  }

  function restoreConflict(expectedUpdatedAt, current) {
    return httpError(409, 'REPORT_VERSION_CONFLICT', 'Báo cáo đã thay đổi sau khi màn hình lịch sử được mở. Hãy tải lại lịch sử trước khi khôi phục.', {
      expected_updated_at: expectedUpdatedAt,
      current_updated_at: current?.updated_at || current?.created_at || null
    });
  }

  function unsafeSnapshotError(validation) {
    const structural = validation?.issues?.some((issue) => issue.code === 'ROLLBACK_SNAPSHOT_INVALID' || issue.code === 'ROLLBACK_UNSUPPORTED_SCHEMA_VERSION');
    return httpError(
      422,
      structural ? 'ROLLBACK_SNAPSHOT_INVALID' : 'ROLLBACK_VERSION_UNSAFE',
      structural ? 'Snapshot phiên bản không hợp lệ' : 'Phiên bản báo cáo chưa đủ dữ liệu lịch sử để khôi phục an toàn',
      validation?.issues || []
    );
  }

  // Keep public helpers and transaction ownership in this service.
  function validateRestoreEventLinks(args) {
    return approvedReportData.validateRestoreEventLinks({ ...args, normalizeDateValue, httpError });
  }

  function replaceApprovedChildrenFromSnapshot(args) {
    return approvedReportData.replaceApprovedChildrenFromSnapshot({ ...args, machineLineFields: MACHINE_LINE_FIELDS, dbJson, httpError });
  }

  async function restoreApprovedReportVersion({ reportId, versionNo, reason, userId, actor, req = null, expectedUpdatedAt = null }) {
    if (!(await hasPermission(actor, 'REPORT_APPROVED_EDIT'))) {
      throw httpError(403, 'PERMISSION_DENIED', 'Bạn không có quyền khôi phục báo cáo đã duyệt');
    }
    const id = Number(reportId);
    const version = Number(versionNo);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(version) || version <= 0) {
      throw httpError(422, 'INVALID_REPORT_VERSION', 'Phiên bản báo cáo không hợp lệ');
    }
    const changeReason = String(reason || '').trim().slice(0, 500);
    if (!changeReason) throw httpError(422, 'CHANGE_REASON_REQUIRED', 'Vui lòng nhập lý do khôi phục phiên bản');

    return withApprovedReportTransaction(db, reportId, async (connection) => {
      await AuditService.ensureSchema();

      const [currentRows] = await connection.query('SELECT * FROM production_reports WHERE id=? FOR UPDATE', [id]);
      const currentRow = currentRows[0];
      if (!currentRow) throw httpError(404, 'REPORT_NOT_FOUND', 'Không tìm thấy báo cáo');

      await assertProcessScope(actor, currentRow.process_id, { executor: connection, action: 'REPORT_VERSION_RESTORE' });
      const [xlbvProcessRows] = await connection.query('SELECT process_code FROM processes WHERE id=? LIMIT 1', [currentRow.process_id]);
      const isXlbvProcess = String(xlbvProcessRows[0]?.process_code || '').trim().toUpperCase() === 'XLBV';
      if (expectedUpdatedAt && !timestampsEqual(expectedUpdatedAt, currentRow.updated_at || currentRow.created_at)) {
        throw restoreConflict(expectedUpdatedAt, currentRow);
      }

      const [versionRows] = await connection.query(
        `SELECT snapshot_json
           FROM report_versions
          WHERE report_type='approved' AND report_id=? AND version_no=?
          LIMIT 1`,
        [id, version]
      );
      if (!versionRows[0]) throw httpError(404, 'REPORT_VERSION_NOT_FOUND', 'Không tìm thấy phiên bản cần khôi phục');

      const target = parseSnapshotJson(versionRows[0].snapshot_json);
      const validation = validateApprovedVersionSnapshot(target);
      if (!validation.valid) throw unsafeSnapshotError(validation);
      assertApprovedVersionSnapshotSafe(target);

      if (Number(target.report.id) !== id) {
        throw httpError(422, 'ROLLBACK_SNAPSHOT_INVALID', 'Snapshot không thuộc report hiện tại');
      }
      if (Number(target.report.process_id) !== Number(currentRow.process_id)) {
        await assertProcessScope(actor, target.report.process_id, { executor: connection, action: 'REPORT_VERSION_RESTORE_TARGET' });
        throw httpError(422, 'PROCESS_CHANGE_NOT_SUPPORTED', 'Không hỗ trợ đổi công đoạn qua khôi phục phiên bản');
      }

      // A restored approved XLBV version must carry a mapping consistent with
      // the exact persisted report values; never restore a stale v1 snapshot.
      const { parseExtraData } = require('../../shared/productionMetricPrimitives.cjs');
      const { savedMapping } = require('../../shared/xlbvSavedSummary.cjs');
      const currentXlbvExtra = parseExtraData(currentRow.extra_data, true);
      const targetXlbvExtra = parseExtraData(target.report.extra_data, true);
      const hasXlbvMapping = currentXlbvExtra.xlbv_mapping_v1 !== undefined
        || targetXlbvExtra.xlbv_mapping_v1 !== undefined;
      const targetXlbvIdentity = String(target.report.process_code || '').trim().toUpperCase() === 'XLBV';
      const currentXlbvIdentity = String(currentRow.process_code || '').trim().toUpperCase() === 'XLBV';
      if ((isXlbvProcess || hasXlbvMapping || targetXlbvIdentity || currentXlbvIdentity)
          && (!isXlbvProcess || !savedMapping(target.report))) {
        throw httpError(422, 'INVALID_XLBV_RESTORE_MAPPING', 'Phiên bản XLBV khôi phục thiếu mapping hợp lệ hoặc công đoạn không khớp');
      }
      require('./submissionRequestFingerprint').assertRestoreFingerprint(currentRow.extra_data, target.report.extra_data);
      require('./gcAccountingSnapshotService').assertGcRestoreIdentity(currentRow,target.report);
      const current = await loadApprovedAggregateSnapshot({ reportId: id, executor: connection });
      if (!current) throw httpError(404, 'REPORT_NOT_FOUND', 'Không tìm thấy aggregate báo cáo hiện tại');

      const gc = require('./gcAccountingSnapshotService');
      const lockedGcAccounting = await gc.loadGcAccounting(connection,currentRow,current.machineLines.map(entry=>entry.line),{lock:true});
      gc.assertSharedAccountingUnchanged(target.gc_accounting,lockedGcAccounting);
      // Validate every F05 reference before any destructive child replacement.
      await validateRestoreEventLinks({ snapshot: target, executor: connection });

      const preRestoreVersion = await createApprovedReportVersion({
        reportId: id,
        reason: `Trước khi khôi phục V${version}: ${changeReason}`,
        userId
      }, connection);

      const parentFields = REPORT_FIELDS.filter((field) => !['id'].includes(field));
      const parentValues = parentFields.map((field) => {
        if (field === 'extra_data') return dbJson(target.report[field]);
        return target.report[field] ?? null;
      });
      await connection.query(
        `UPDATE production_reports SET ${parentFields.map((field) => `${field}=?`).join(',')}, updated_at=NOW() WHERE id=?`,
        [...parentValues, id]
      );

      await replaceApprovedChildrenFromSnapshot({ reportId: id, snapshot: target, executor: connection });

      const after = await loadApprovedAggregateSnapshot({ reportId: id, executor: connection });
      if ((isXlbvProcess || hasXlbvMapping) && !savedMapping(after.report)) {
        throw httpError(422, 'INVALID_XLBV_RESTORE_MAPPING', 'Snapshot XLBV sau khôi phục không khớp dữ liệu');
      }
      const afterValidation = validateApprovedVersionSnapshot(after);
      if (!afterValidation.valid) {
        throw httpError(422, 'ROLLBACK_RESTORE_MISMATCH', 'Aggregate sau khôi phục không còn là snapshot v2 hợp lệ', afterValidation.issues);
      }
      if (!approvedSnapshotsEqual(target, after)) {
        throw httpError(422, 'ROLLBACK_RESTORE_MISMATCH', 'Aggregate sau khôi phục không khớp phiên bản đích');
      }

      const newVersion = await createApprovedReportVersion({
        reportId: id,
        reason: `Khôi phục từ V${version}: ${changeReason}`,
        userId
      }, connection);

      await AuditService.logActivity({
        userId,
        action: 'REPORT_RESTORED',
        entityType: 'approved_report',
        entityId: id,
        description: `Khôi phục toàn bộ aggregate báo cáo #${id} từ phiên bản ${version} thành phiên bản ${newVersion}`,
        metadata: {
          restored_from_version: version,
          pre_restore_version: preRestoreVersion,
          new_version: newVersion,
          reason: changeReason,
          work_date: normalizeDateValue(target.report.work_date)
        },
        req
      }, connection);

      return {
        report: after.report,
        aggregate: after,
        version: newVersion,
        pre_restore_version: preRestoreVersion,
        restored_from_version: version,
        before: current.report,
        beforeAggregate: current
      };
    });
  }
  return { restoreApprovedReportVersion, normalizeVersionSnapshot, validateRestoreEventLinks, replaceApprovedChildrenFromSnapshot };
}

module.exports = { createApprovedReportRestoreService };
