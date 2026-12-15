const { hasPermission } = require('../services/permissionService');
const { updateApprovedReport } = require('../services/approvedReportEditService');
const { createApprovedReportFromExcel } = require('../services/approvedReportExcelCreateService');
const { envEnabled } = require('../utils/featureFlags');
const { sanitizeExcelPatch } = require('../../shared/excelSyncContract.cjs');

function cleanPatch(input = {}) {
  return sanitizeExcelPatch(input);
}

exports.syncExcelEdits = async (req, res) => {
  if (!(await hasPermission(req.user, 'EXCEL_DB_SYNC'))) return res.status(403).json({ success:false, code:'PERMISSION_DENIED', message:'Bạn không có quyền đồng bộ Excel về DB' });
  const changes = Array.isArray(req.body?.changes) ? req.body.changes : [];
  if (changes.length > 200) return res.status(422).json({ success: false, code: 'EXCEL_SYNC_BATCH_TOO_LARGE', message: 'Mỗi lần đồng bộ tối đa 200 thay đổi Excel. Vui lòng chia nhỏ danh sách.' });
  if (!changes.length) return res.status(422).json({ success: false, message: 'Không có thay đổi Excel để đồng bộ' });

  const seenReportIds = new Set();
  for (const change of changes) {
    if (change?.create === true) continue;
    const id = Number(change?.id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    if (seenReportIds.has(id)) {
      return res.status(422).json({
        success: false, code: 'EXCEL_SYNC_DUPLICATE_REPORT_ID',
        message: 'Một báo cáo xuất hiện nhiều lần trong danh sách đồng bộ. Hãy kiểm tra lại Excel.'
      });
    }
    seenReportIds.add(id);
  }

  const results = [];
  const affectedDates = new Set();
  const addAffectedDate = (value) => affectedDates.add(value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10));
  for (const change of changes) {
    const id = Number(change?.id);
    try {
      if (change?.create === true) {
        if (change?.invalid) throw Object.assign(new Error(change.error || 'Dòng Excel mới không hợp lệ'), { status: 422, code: 'EXCEL_NEW_ROW_INVALID', isPublic: true });
        const created = await createApprovedReportFromExcel({ data: change?.data || {}, userId: req.user.id, actor: req.user, req, sourceMeta: change?.source || null });
        addAffectedDate(created.report.work_date);
        results.push({ id: created.report.id, create: true, success: true, version: created.version, updated_at: created.report.updated_at || created.report.created_at || null });
        continue;
      }
      if (!Number.isSafeInteger(id) || id <= 0) {
        throw Object.assign(new Error('Mã báo cáo Excel không hợp lệ'), { status: 422, code: 'EXCEL_REPORT_ID_INVALID', isPublic: true });
      }
      if (typeof change?.expected_updated_at !== 'string' || !change.expected_updated_at.trim() || !Number.isFinite(Date.parse(change.expected_updated_at))) {
        throw Object.assign(new Error('Thiếu phiên bản báo cáo hợp lệ. Hãy xuất lại Excel từ hệ thống.'), { status: 422, code: 'EXCEL_REPORT_VERSION_REQUIRED', isPublic: true });
      }
      const patch = cleanPatch(change?.patch);
      if (!Object.keys(patch).length) {
        results.push({ id, success: true, skipped: true, message: 'Không có cột được phép thay đổi' });
        continue;
      }
      const sourceName = String(change?.source?.file || '').slice(0, 180);
      const reason = `Đồng bộ chỉnh sửa Excel${sourceName ? `: ${sourceName}` : ''}`.slice(0, 500);
      const result = await updateApprovedReport({
        reportId: id,
        patch,
        reason,
        userId: req.user.id,
        actor: req.user,
        req,
        expectedUpdatedAt: change?.expected_updated_at || null,
        source: 'excel',
        sourceMeta: change?.source || null
      });
      addAffectedDate(result.before.work_date);
      addAffectedDate(result.report.work_date);
      results.push({ id, success: true, version: result.version, updated_at: result.report.updated_at || null });
    } catch (error) {
      results.push({
        id,
        success: false,
        status: Number(error.status || 500),
        code: error.code || 'EXCEL_SYNC_FAILED',
        message: error.isPublic ? error.message : 'Không thể đồng bộ thay đổi Excel',
        errors: error.details || undefined
      });
    }
  }

  let excelSync = { status: 'disabled' };
  if (affectedDates.size && envEnabled('ENABLE_SERVER_HEAVY_EXCEL') && envEnabled('ENABLE_EXCEL_EXPORT_WORKER')) {
    try {
      await require('../services/excelExportJobQueue').enqueueMonthlyDates([...affectedDates], req.user?.id);
      excelSync = { status: 'queued' };
    } catch (error) {
      console.error('APPROVED_REPORT_EXCEL_ENQUEUE_FAILED', { code: error?.code || null });
      excelSync = { status: 'failed', code: 'EXCEL_SYNC_ENQUEUE_FAILED' };
    }
  }

  const failed = results.filter((item) => !item.success);
  return res.status(failed.length ? 207 : 200).json({
    success: failed.length === 0,
    partial_success: failed.length > 0 && failed.length < results.length,
    total: results.length,
    succeeded: results.length - failed.length,
    failed: failed.length,
    excel_sync: excelSync,
    results
  });
};
