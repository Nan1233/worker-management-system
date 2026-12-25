const db = require('../config/db');
const { getProcessMachinePolicy } = require('../domain/processMachinePolicy');
const { shortageHours, countedNg } = require('../../shared/inspectionK2Workbook.cjs');
const { createApprovedReportRestoreService } = require('./approvedReportRestoreService');
const { withApprovedReportTransaction } = require('./approvedReportTransaction');
const approvedReportData = require('../models/approvedReportSnapshotDataModel');
const AuditService = require('./auditService');
const { normalizeApprovedReportPatch, getApprovedReportChangedFields } = require('../utils/approvedReportEditData');
const { validateProductionReport } = require('../utils/reportValidation');
const { validateMasterData } = require('./reportBusinessValidationService');
const { recalculateReportOutput } = require('./productionOutputCalculationService');
const { assertProcessScope } = require('./processAuthorizationService');
const { hasPermission } = require('./permissionService');
const {
  createApprovedReportVersion,
  parseSnapshotJson,
  loadApprovedAggregateSnapshot,
  validateApprovedVersionSnapshot,
  assertApprovedVersionSnapshotSafe,
  approvedSnapshotsEqual,
  REPORT_FIELDS,
  MACHINE_LINE_FIELDS
} = require('./approvedVersionSnapshotService');

function loadApprovedSnapshot(reportId, executor = db) {
  return approvedReportData.loadApprovedSnapshot(reportId, executor);
}

function timestampsEqual(expected, actual) {
  if (!expected) return true;
  const a = new Date(expected).getTime();
  const b = new Date(actual || 0).getTime();
  return Number.isFinite(a) && Number.isFinite(b) && a === b;
}

function httpError(status, code, message, details) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.isPublic = true;
  if (details) error.details = details;
  return error;
}

async function updateApprovedReport({ reportId, patch, reason, userId, actor, req = null, expectedUpdatedAt = null, source = 'web', sourceMeta = null }) {
  if (!(await hasPermission(actor, 'REPORT_APPROVED_EDIT'))) {
    throw httpError(403, 'PERMISSION_DENIED', 'Bạn không có quyền sửa báo cáo đã duyệt');
  }
  if (!Number.isInteger(Number(reportId)) || Number(reportId) <= 0) {
    throw httpError(422, 'INVALID_REPORT_ID', 'ID báo cáo không hợp lệ');
  }
  const changeReason = String(reason || '').trim().slice(0, 500);
  if (!changeReason) throw httpError(422, 'CHANGE_REASON_REQUIRED', 'Vui lòng nhập lý do chỉnh sửa báo cáo đã duyệt');

  if (source === 'excel' && (typeof expectedUpdatedAt !== 'string' ||
      !expectedUpdatedAt.trim() || !Number.isFinite(Date.parse(expectedUpdatedAt)))) {
    throw httpError(422, 'EXCEL_REPORT_VERSION_REQUIRED', 'Thiếu phiên bản báo cáo hợp lệ. Hãy xuất lại Excel từ hệ thống.');
  }

  return withApprovedReportTransaction(db, reportId, async (connection) => {
    const [lockedRows] = await connection.query('SELECT * FROM production_reports WHERE id=? FOR UPDATE', [Number(reportId)]);
    if (!lockedRows[0]) throw httpError(404, 'REPORT_NOT_FOUND', 'Không tìm thấy báo cáo');
    await assertProcessScope(actor, lockedRows[0].process_id, { executor: connection, action: source === 'excel' ? 'REPORT_APPROVED_EDIT_EXCEL' : 'REPORT_APPROVED_EDIT' });

    const before = await loadApprovedSnapshot(Number(reportId), connection);
    const [xlbvProcessRows] = await connection.query('SELECT process_code FROM processes WHERE id=? LIMIT 1', [before.process_id]);
    const isXlbvProcess = String(xlbvProcessRows[0]?.process_code || '').trim().toUpperCase() === 'XLBV';
    const { parseExtraData } = require('../../shared/productionMetricPrimitives.cjs');
    const { savedMapping } = require('../../shared/xlbvSavedSummary.cjs');
    const persistedExtra = parseExtraData(before.extra_data, true);
    const hasXlbvMapping = Object.prototype.hasOwnProperty.call(persistedExtra, 'xlbv_mapping_v1');
    const isXlbvReport = isXlbvProcess
      || String(before.process_code || '').trim().toUpperCase() === 'XLBV'
      || hasXlbvMapping;
    // Fail closed for both historical unmapped XLBV and mapped rows whose
    // process identity drifted. A valid mapping does not authorize remapping.
    if (isXlbvReport && (!isXlbvProcess || !savedMapping(before))) {
      throw httpError(422, 'INVALID_XLBV_APPROVED_MAPPING', 'Báo cáo XLBV thiếu mapping hợp lệ hoặc công đoạn không khớp; không cho phép sửa trực tiếp');
    }
    if (expectedUpdatedAt && !timestampsEqual(expectedUpdatedAt, before.updated_at || before.created_at)) {
      const conflictMessage = source === 'excel'
        ? 'Báo cáo đã thay đổi sau khi file Excel được tạo. Hãy đồng bộ Excel mới rồi sửa lại.'
        : 'Báo cáo đã được người khác cập nhật. Vui lòng tải lại dữ liệu trước khi lưu.';
      throw httpError(409, 'REPORT_VERSION_CONFLICT', conflictMessage, {
        expected_updated_at: expectedUpdatedAt,
        current_updated_at: before.updated_at || before.created_at || null
      });
    }
    const inputPatch = patch && typeof patch === 'object' ? patch : {};
    require('./gcAccountingSnapshotService').assertIndividualGcEdit(before,inputPatch);
    if (Object.prototype.hasOwnProperty.call(inputPatch, 'process_id') && Number(inputPatch.process_id) !== Number(before.process_id)) {
      throw httpError(422, 'PROCESS_CHANGE_NOT_SUPPORTED', 'Không hỗ trợ chuyển báo cáo đã duyệt sang công đoạn khác');
    }
    // CVK is non-product work (30002, historical 60006). Approved edits
    // cannot reclassify a saved work type or turn attendance into product output.
    const isCvkReport = String(xlbvProcessRows[0]?.process_code || '').trim().toUpperCase() === 'CVK'
      || [30002, 60006].includes(Number(before.process_id));
    if (isCvkReport) {
      if (String(xlbvProcessRows[0]?.process_code || '').trim().toUpperCase() !== 'CVK'
          || !String(persistedExtra.work_type || '').trim()
          || Object.hasOwn(persistedExtra, 'xlbv_mapping_v1')) {
        throw httpError(422, 'CVK_APPROVED_IDENTITY_INVALID', 'Snapshot công việc CVK không đủ thông tin xác thực');
      }
      const immutable = ['work_date','shift','operation_type','operation_mode','machine_no','product_name',
        'deduction_time','standard_output','standard_version_id',
        'machine_standard_id','actual_output','tt_ok','tt_ng','training_percent_snapshot','training_percent'];
      const dateKey = v => v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '').slice(0,10);
      const changed = immutable.some(key => {
        if (!Object.hasOwn(inputPatch,key)) return false;
        if (key === 'work_date') return dateKey(inputPatch[key]) !== dateKey(before[key]);
        if (key === 'training_percent') return Number(inputPatch[key]) !== Number(before.training_percent_snapshot ?? before.training_percent);
        const v = inputPatch[key], old = before[key];
        return (v == null || v === '') !== (old == null || old === '')
          || (v != null && old != null && String(v).trim() !== String(old).trim() && Number(v) !== Number(old));
      });
      if (changed || ['extra_data','defects','deductions'].some(key => Object.hasOwn(inputPatch,key))) {
        throw httpError(422, 'CVK_APPROVED_WORK_IMMUTABLE', 'CVK chỉ cho phép sửa ghi chú và giờ làm hợp lệ; không thay đổi loại công việc hoặc số liệu phi sản phẩm');
      }
    }
    const isMachineReport = String(before.operation_mode || '').toUpperCase() === 'MACHINE';
    const aggregateKeys = ['standard_output', 'actual_output', 'tt_ok', 'tt_ng', 'machine_no', 'product_name', 'defects', 'deductions', 'total_time', 'actual_time', 'deduction_time'];
    if (isMachineReport && aggregateKeys.some((key) => Object.prototype.hasOwnProperty.call(inputPatch, key))) {
      throw httpError(422, 'MACHINE_AGGREGATE_READ_ONLY', 'Báo cáo Máy chỉ cho phép sửa % học việc và ghi chú trong Excel; dữ liệu máy phải sửa từ màn hình báo cáo chi tiết.');
    }

    if (isCvkReport) {
      // Number(null), Number('') and Number(whitespace) are zero in JS.
      // Reject missing/invalid attendance input before the shared normalizer
      // can silently turn it into a valid-looking approved hour value.
      for (const key of ['actual_time', 'total_time']) {
        if (!Object.hasOwn(inputPatch, key)) continue;
        const raw = inputPatch[key];
        if (raw == null || typeof raw === 'boolean' ||
            (typeof raw !== 'number' && typeof raw !== 'string') ||
            (typeof raw === 'string' && !raw.trim()) ||
            !Number.isFinite(Number(raw)) || Number(raw) < 0) {
          throw httpError(422, 'INVALID_CVK_HOURS', 'Giờ làm CVK phải là số hợp lệ, không âm và không được để trống');
        }
      }
      // A supplied total must agree with the actual hours and immutable deduction,
      // including when only total_time is sent in a full-form patch.
      if (Object.hasOwn(inputPatch, 'total_time')) {
        const actual = Object.hasOwn(inputPatch, 'actual_time')
          ? Number(inputPatch.actual_time) : Number(before.actual_time);
        const expected = actual + Number(before.deduction_time);
        if (!Number.isFinite(expected) || Math.abs(Number(inputPatch.total_time) - expected) > 0.02) {
          throw httpError(422, 'CVK_TIME_MISMATCH', 'Tổng giờ CVK phải bằng giờ thực tế cộng giờ khấu trừ đã duyệt');
        }
      }
    }
    const normalizedPatch = normalizeApprovedReportPatch(inputPatch, before, isMachineReport);
    if (isCvkReport) {
      // CVK attendance hours may change, but deductions and output remain immutable.
      const cvkTimeEdit = ['actual_time','total_time'].some(key => Object.hasOwn(inputPatch, key)
        && Number(inputPatch[key]) !== Number(before[key]));
      if (cvkTimeEdit && Object.hasOwn(inputPatch, 'total_time') &&
          Math.abs(Number(inputPatch.total_time) - (Number(inputPatch.actual_time ?? before.actual_time) + Number(before.deduction_time))) > 0.02) {
        throw httpError(422, 'CVK_TIME_MISMATCH', 'Tổng giờ CVK phải bằng giờ thực tế cộng giờ khấu trừ đã duyệt');
      }
      if (!cvkTimeEdit) {
        normalizedPatch.total_time = before.total_time;
        normalizedPatch.actual_time = before.actual_time;
      }
      for (const key of ['deduction_time','actual_output','tt_ok','tt_ng',
        'operation_mode','operation_type','machine_no','product_name']) normalizedPatch[key] = before[key];
    }

    const payload = {
      ...before,
      ...normalizedPatch,
      defects: normalizedPatch.defects ?? before.defects,
      deductions: normalizedPatch.deductions ?? before.deductions
    };
    const explicitK2 = getProcessMachinePolicy(before.process_id).code === 'K2' && shortageHours(payload.extra_data).present;
    if (explicitK2 && isMachineReport && Object.hasOwn(normalizedPatch, 'extra_data') && shortageHours(before.extra_data).value !== shortageHours(payload.extra_data).value) {
      throw httpError(422, 'MACHINE_AGGREGATE_READ_ONLY', 'Giờ thiếu Kiểm 2 phải sửa từ màn hình báo cáo chi tiết.');
    }
    if (explicitK2 && !isMachineReport && (Array.isArray(normalizedPatch.defects) || Object.hasOwn(normalizedPatch, 'tt_ok') || Object.hasOwn(normalizedPatch, 'tt_ng') || Object.hasOwn(normalizedPatch, 'actual_output') || !shortageHours(before.extra_data).present)) {
      if (Array.isArray(normalizedPatch.defects) || !shortageHours(before.extra_data).present) {
        const [catalogue] = await connection.query("SELECT id, defect_name FROM defect_types WHERE process_id=? AND status='active'", [before.process_id]);
        const names = new Map(catalogue.map(item => [Number(item.id), item.defect_name]));
        if (!Array.isArray(payload.defects) || payload.defects.some(item => !names.has(Number(item.defect_type_id)) || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) < 0)) {
          throw httpError(422, 'MASTER_DATA_INVALID', 'Loại lỗi hoặc số lượng lỗi Kiểm 2 không hợp lệ');
        }
        payload.tt_ng = countedNg(payload.defects.map(item => ({ ...item, defect_name: names.get(Number(item.defect_type_id)) })));
      } else payload.tt_ng = before.tt_ng;
      payload.actual_output = Number(payload.tt_ok) + Number(payload.tt_ng);
    }
    if (isMachineReport) {
      // Machine reports keep their time/standards on production_report_machine_lines (GC stores parent
      // actual_time = 0). The validator only waives the parent-time rule when machine lines are present,
      // so hand it the stored lines (validation input only; they are never written here).
      const [storedLines] = explicitK2
        ? await connection.query('SELECT id,machine_time_hours,deduction_time_hours FROM production_report_machine_lines WHERE report_id=?', [Number(reportId)])
        : await connection.query('SELECT id FROM production_report_machine_lines WHERE report_id=?', [Number(reportId)]);
      if (explicitK2) {
        const f = shortageHours(payload.extra_data);
        if (!f.valid || !f.present || storedLines.length !== 1) {
          throw httpError(422, 'INVALID_K2_HOURS', 'Dữ liệu giờ máy Kiểm 2 không hợp lệ');
        }
        // The persisted line schema stores gross V and deductions E, not W.
        // Derive W independently from stored V and F, never from parent W.
        const line = storedLines[0];
        const numeric = value => typeof value === 'number' || (typeof value === 'string' && value.trim() !== '') ? Number(value) : NaN;
        const gross = numeric(line.machine_time_hours);
        const deduction = numeric(line.deduction_time_hours);
        const actual = gross - f.value;
        const same = (value, expected) => Number.isFinite(numeric(value)) && Math.abs(numeric(value)-expected)<=.02;
        if (![gross,deduction,actual].every(n=>Number.isFinite(n)&&n>=0&&n<=12) ||
            actual<=0 || !same(payload.total_time,gross) ||
            !same(payload.actual_time,actual) || !same(payload.deduction_time,deduction)) {
          throw httpError(422,'INVALID_K2_HOURS','Giờ dòng máy Kiểm 2 không khớp V/W/E đã lưu');
        }
        line.actual_time_hours = actual;
      }
      payload.machine_lines = Array.isArray(storedLines) ? storedLines : [];
    }
    const xlbvClassification = isXlbvProcess ? savedMapping(before)?.classification : null;
    const validation = validateProductionReport(payload, {
      enforceBackDate: false, skipActualOutputFormula: true,
      xlbvNonProduct: ['INDIRECT', 'OUTSIDE'].includes(xlbvClassification)
    });
    if (!validation.valid) throw httpError(422, 'REPORT_VALIDATION_FAILED', 'Dữ liệu báo cáo không hợp lệ', validation.errors);
    await require("./customReportCategoryService").ensureCustomReportCategories({
      processId: Number(before.process_id),
      defects: validation.normalized.defects,
      deductions: validation.normalized.deductions,
      query: async (sql, params) => (await connection.query(sql, params))[0],
    });
    // Master data (machine/product/standard lookups) only matters when the patch can change something it
    // governs. A note/shift-style edit must not be blocked because the stored values (for example a
    // multi-machine "M05, M06" list or a product whose standard has since ended) no longer resolve today.
    const MASTER_RELEVANT_KEYS = ['product_name', 'machine_no', 'work_date', 'operation_type', 'operation_mode', 'defects', 'deductions', 'tt_ok', 'tt_ng', 'actual_output', 'actual_time', 'total_time', 'deduction_time', 'standard_output'];
    const masterRelevant = MASTER_RELEVANT_KEYS.some((key) => {
      // CVK attendance hours do not depend on current product standards.
      if (isCvkReport && ['actual_time','total_time'].includes(key)) return false;
      if (!Object.prototype.hasOwnProperty.call(inputPatch, key)) return false;
      // An unchanged full-form field must not force a historical report to resolve
      // against today's master data. Collections are validated when explicitly edited.
      if (key === 'defects' || key === 'deductions') return true;
      const beforeValue = before[key];
      const nextValue = validation.normalized[key];
      if (key === 'work_date') {
        const dateKey = (value) => value instanceof Date
          ? value.toISOString().slice(0, 10)
          : String(value ?? '').trim().slice(0, 10);
        return dateKey(beforeValue) !== dateKey(nextValue);
      }
      const numericKeys = ['tt_ok','tt_ng','actual_output','actual_time','total_time','deduction_time','standard_output'];
      if (numericKeys.includes(key)) return Number(beforeValue) !== Number(nextValue);
      return String(beforeValue ?? '').trim() !== String(nextValue ?? '').trim();
    });
    const master = !masterRelevant ? { valid: true, authoritativeDefects: [] } : await validateMasterData({
      workerId: before.worker_id,
      processId: before.process_id,
      machineNo: validation.normalized.machine_no,
      productName: validation.normalized.product_name,
      defects: validation.normalized.defects,
      deductions: validation.normalized.deductions,
      operationType: validation.normalized.operation_type ?? payload.operation_type,
      workDate: validation.normalized.work_date,
      ...(Number(before.process_id) === 1 ? { operationMode: validation.normalized.operation_mode ?? payload.operation_mode, historicalManualReport: before } : {})
    });
    if (!master.valid) throw httpError(422, 'MASTER_DATA_INVALID', 'Dữ liệu danh mục không hợp lệ', master.errors);

    // Full-form edits may resend unchanged authority fields. Preserve the historical snapshot.
    const authorityValue = (key, value) => {
      if (value == null) return '';
      if (key === 'work_date' && value instanceof Date) return value.toISOString().slice(0, 10);
      const normalized = String(value).trim();
      return key === 'work_date' ? normalized.slice(0, 10) : normalized;
    };
    const authorityKeys = Number(before.process_id) === 1 ? ['product_name','machine_no','work_date','operation_type','operation_mode'] : ['product_name','machine_no','work_date'];
    const authorityChanged = authorityKeys.some((key) =>
      Object.prototype.hasOwnProperty.call(inputPatch, key) &&
      authorityValue(key, validation.normalized[key]) !== authorityValue(key, before[key])
    );
    validation.normalized.standard_output = authorityChanged ? Number(master.standardOutput) : (Number(before.process_id) === 1 ? before.standard_output : Number(before.standard_output));
    validation.normalized.standard_version_id = authorityChanged ? master.standardVersionId : (before.standard_version_id || null);
    validation.normalized.machine_standard_id = authorityChanged ? master.machineStandardId : (before.machine_standard_id || null);
    const needsOutputRecalculation = !isMachineReport && (
      Array.isArray(normalizedPatch.defects)
      || Object.prototype.hasOwnProperty.call(normalizedPatch, 'tt_ok')
      || authorityChanged
    );
    if (needsOutputRecalculation) {
      const output = explicitK2 ? { ttOk: validation.normalized.tt_ok, totalNg: validation.normalized.tt_ng, actualOutput: Number(validation.normalized.tt_ok) + Number(validation.normalized.tt_ng) } : recalculateReportOutput({
        ttOk: validation.normalized.tt_ok,
        processId: before.process_id,
        defects: masterRelevant ? master.authoritativeDefects : validation.normalized.defects,
      });
      validation.normalized.tt_ok = output.ttOk;
      validation.normalized.tt_ng = output.totalNg;
      validation.normalized.actual_output = output.actualOutput;
    }

    if (isCvkReport) {
      // Preserve non-product identity, deductions, and output; keep validated hours.
      for (const key of ['machine_no','product_name','shift','work_date','operation_type','operation_mode',
        'deduction_time','standard_output','standard_version_id',
        'machine_standard_id','actual_output','tt_ok','tt_ng']) validation.normalized[key] = before[key];
    }

    // Approved XLBV v1 metrics are bound to an immutable saved mapping.
    // Until an owner-approved remapping flow exists, fail closed instead of
    // silently changing columns while leaving extra_data.xlbv_mapping_v1 stale.
    if (isXlbvReport) {
      if (hasXlbvMapping) {
        const boundFields = ['work_date', 'shift', 'total_time', 'actual_time', 'deduction_time', 'standard_output', 'actual_output', 'tt_ok', 'tt_ng', 'product_name', 'machine_no', 'operation_type', 'operation_mode', 'standard_version_id', 'machine_standard_id'];
        const numericBoundFields = new Set(['total_time', 'actual_time', 'deduction_time', 'standard_output', 'actual_output', 'tt_ok', 'tt_ng']);
        const dateKey = (value) => value instanceof Date
          ? value.toISOString().slice(0, 10)
          : String(value ?? '').trim().slice(0, 10);
        const boundFieldChanged = boundFields.some(key => key === 'work_date'
          ? dateKey(validation.normalized[key]) !== dateKey(before[key])
          : numericBoundFields.has(key)
            ? Number(validation.normalized[key]) !== Number(before[key])
            : String(validation.normalized[key] ?? '') !== String(before[key] ?? ''));
        if (boundFieldChanged
            || ['extra_data', 'defects', 'deductions'].some(key => Object.prototype.hasOwnProperty.call(inputPatch, key))) {
          throw httpError(422, 'XLBV_APPROVED_REMAPPING_REQUIRED', 'Không thể thay đổi số liệu XLBV đã duyệt khi chưa có luồng tạo lại mapping');
        }
      }
    }
    const preserveGcMachine = Number(before.process_id) === 1 && isMachineReport;
    if (preserveGcMachine) {
      for (const key of ['machine_no','product_name','shift','work_date','operation_type','operation_mode','total_time','actual_time','deduction_time','standard_output','standard_version_id','machine_standard_id','actual_output','tt_ok','tt_ng']) {
        if (Object.hasOwn(inputPatch, key) && ['shift','work_date','operation_type','operation_mode'].includes(key) && authorityValue(key, inputPatch[key]) !== authorityValue(key, before[key])) {
          throw httpError(422, 'GC_MACHINE_SCOPE_READ_ONLY', 'GC: không thay đổi phạm vi báo cáo máy qua chỉnh sửa tổng hợp');
        }
        validation.normalized[key] = before[key];
      }
    }
    const allowed = ['machine_no','product_name','note','shift','work_date','operation_type','operation_mode','total_time','actual_time','deduction_time','standard_output','standard_version_id','machine_standard_id','actual_output','tt_ok','tt_ng'];
    await createApprovedReportVersion({ reportId: Number(reportId), reason: changeReason, userId }, connection);
    const values = allowed.map((key) => validation.normalized[key]);
    // Production databases may predate production_reports.updated_by. Preserve
    // compatibility without changing schema: audit/version records still capture
    // the actor, and updated_at remains the optimistic-concurrency timestamp.
    const [updatedByColumn] = await connection.query(
      `SELECT 1 AS present
         FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'production_reports'
          AND column_name = 'updated_by'
        LIMIT 1`
    );
    const hasUpdatedBy = Array.isArray(updatedByColumn) && updatedByColumn.length > 0;
    const updateColumns = [...allowed.map((key) => `${key}=?`)];
    const updateValues = [...values];
    // K1 form metadata is editable, but never accept arbitrary extra_data keys
    // that could change the process or non-product-work classification.
    if (Number(before.process_id) === 4 && Object.prototype.hasOwnProperty.call(inputPatch, 'extra_data')) {
      const { parseExtraData } = require('../../shared/productionMetricPrimitives.cjs');
      const incoming = inputPatch.extra_data;
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
        throw httpError(422, 'INVALID_K1_EXTRA_DATA', 'Thông tin riêng Kiểm 1 không hợp lệ');
      }
      const extra = parseExtraData(before.extra_data, true);
      for (const key of ['press_date','press_box_shift','k1_deduction_work','deduction_work']) {
        if (!Object.prototype.hasOwnProperty.call(incoming, key)) continue;
        const raw = incoming[key];
        if (raw !== null && typeof raw !== 'string') throw httpError(422, 'INVALID_K1_EXTRA_DATA', 'Thông tin riêng Kiểm 1 phải là văn bản');
        const value = String(raw ?? '').trim();
        if (value.length > 500) throw httpError(422, 'INVALID_K1_EXTRA_DATA', 'Thông tin riêng Kiểm 1 quá dài');
        if (key === 'press_date' && value) {
          const date = new Date(value + 'T00:00:00Z');
          if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== value) {
            throw httpError(422, 'INVALID_K1_EXTRA_DATA', 'Ngày tháng Ép không hợp lệ');
          }
        }
        if (key === 'k1_deduction_work' || key === 'deduction_work') {
          extra.k1_deduction_work = value;
          extra.deduction_work = value;
        } else extra[key] = value;
      }
      updateColumns.push('extra_data=?');
      updateValues.push(JSON.stringify(extra));
    }
    if (explicitK2 && Object.hasOwn(normalizedPatch, 'extra_data')) {
      updateColumns.push('extra_data=?');
      updateValues.push(JSON.stringify(normalizedPatch.extra_data));
    }
    if (hasUpdatedBy) {
      updateColumns.push('updated_by=?');
      updateValues.push(userId);
    }
    updateColumns.push('updated_at=NOW()');
    await connection.query(
      `UPDATE production_reports SET ${updateColumns.join(',')} WHERE id=?`,
      [...updateValues, Number(reportId)]
    );

    // These guarded reports allow no child-detail mutation; preserve the saved rows.
    if (!isXlbvReport && !isCvkReport && !preserveGcMachine) {
      await connection.query('DELETE FROM production_report_defects WHERE report_id=?', [Number(reportId)]);
      for (const item of validation.normalized.defects) {
        await connection.query('INSERT INTO production_report_defects(report_id,defect_type_id,quantity) VALUES(?,?,?)', [Number(reportId), item.defect_type_id, item.quantity]);
      }
      await connection.query('DELETE FROM production_report_deductions WHERE report_id=?', [Number(reportId)]);
      for (const item of validation.normalized.deductions) {
        await connection.query('INSERT INTO production_report_deductions(report_id,deduction_type_id,hours) VALUES(?,?,?)', [Number(reportId), item.deduction_type_id, item.hours]);
      }

    }
    const after = await loadApprovedSnapshot(Number(reportId), connection);
    const versionNo = await createApprovedReportVersion({ reportId: Number(reportId), reason: changeReason, userId }, connection);
    const changedFields = getApprovedReportChangedFields(before, after);
    await AuditService.logActivity({
      userId,
      action: source === 'excel' ? 'REPORT_UPDATED_FROM_EXCEL' : 'REPORT_UPDATED',
      entityType: 'approved_report',
      entityId: Number(reportId),
      description: `Cập nhật báo cáo phiên bản ${versionNo}${source === 'excel' ? ' từ Excel' : ''}`,
      metadata: { reason: changeReason, source, source_file: sourceMeta?.file || null, source_sheet: sourceMeta?.sheet || null, process_code: sourceMeta?.process_code || null, changed_fields: changedFields },
      req
    }, connection);
    return { report: after, version: versionNo, before };
  });
}

const { restoreApprovedReportVersion, normalizeVersionSnapshot, validateRestoreEventLinks, replaceApprovedChildrenFromSnapshot } =
  createApprovedReportRestoreService({
    db, withApprovedReportTransaction, approvedReportData, AuditService,
    assertProcessScope, hasPermission, createApprovedReportVersion,
    parseSnapshotJson, loadApprovedAggregateSnapshot, validateApprovedVersionSnapshot,
    assertApprovedVersionSnapshotSafe, approvedSnapshotsEqual, REPORT_FIELDS,
    MACHINE_LINE_FIELDS, timestampsEqual, httpError
  });

const { createApprovedEditGuard } = require('./approvedEditConcurrency');
const withApprovedEditConcurrency = createApprovedEditGuard();

const updateApprovedReportSafe = withApprovedEditConcurrency(updateApprovedReport, 'Cập nhật báo cáo đã duyệt');
const restoreApprovedReportVersionSafe = withApprovedEditConcurrency(restoreApprovedReportVersion, 'Khôi phục phiên bản báo cáo');

module.exports = { updateApprovedReport: updateApprovedReportSafe, loadApprovedSnapshot, restoreApprovedReportVersion: restoreApprovedReportVersionSafe, normalizeVersionSnapshot, validateRestoreEventLinks, replaceApprovedChildrenFromSnapshot };
