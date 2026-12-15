const ExcelJS = require('exceljs');
const { EXCEL_SYNC_CONTRACT_VERSION, isExcelMutableField } = require(typeof process.resourcesPath === 'string' && require('node:fs').existsSync(require('node:path').join(process.resourcesPath, 'shared', 'excelSyncContract.cjs')) ? require('node:path').join(process.resourcesPath, 'shared', 'excelSyncContract.cjs') : '../../shared/excelSyncContract.cjs');
const path = require('node:path');

const asText = (value) => {
  if (value && typeof value === 'object' && value.result !== undefined) return asText(value.result);
  if (value && typeof value === 'object' && value.text !== undefined) return asText(value.text);
  return String(value ?? '').trim();
};
const asNumber = (value) => {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'object' && value.result !== undefined) return asNumber(value.result);
  const raw = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  const parsed = Number(raw);
  if (!raw || !Number.isFinite(parsed) || parsed < 0) {
    throw new Error('Giá trị số trong Excel phải là số hữu hạn không âm.');
  }
  return parsed;
};
const asInteger = (value) => asManualIntegerQuantity(value, 'Excel');
// CAN uses kg. Numeric cells are locale-independent; decimal-comma text is
// accepted only when it unambiguously represents a quantity.
function asCanQuantity(value) {
  if (value && typeof value === 'object' && value.result !== undefined) return asCanQuantity(value.result);
  if (value === null || value === undefined || value === '') return 0;
  const raw = typeof value === 'number' || typeof value === 'string' ? String(value).trim().replace(',', '.') : '';
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw) || !Number.isSafeInteger(Math.round(Number(raw)*100))) {
    throw new Error('Cán: sản lượng kg phải là số không âm, tối đa hai chữ số thập phân.');
  }
  return Math.round(Number(raw)*100)/100;
}
function asManualIntegerQuantity(value, processCode) {
  if (value && typeof value === 'object' && value.result !== undefined) return asManualIntegerQuantity(value.result, processCode);
  if (value === null || value === undefined || value === '') return 0;
  const raw = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  if (!/^\d+(?:\.0+)?$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Error(`${processCode}: sản lượng phải là số nguyên không âm.`);
  }
  return Number(raw);
}
const quantityReader = processCode => {
  const code = asText(processCode).toUpperCase();
  return code === 'CAN' ? asCanQuantity : value => asManualIntegerQuantity(value, code || 'Excel');
};
// Historical scalar snapshots may be unknown. Detail cells retain their
// existing blank-as-zero deletion semantics via the original readers.
function nullableNumber(value, reader=asNumber) {
  if (value && typeof value==='object' && ('formula' in value || 'sharedFormula' in value)) {
    if (!Object.prototype.hasOwnProperty.call(value,'result')) throw new Error('Ô công thức Excel thiếu kết quả.');
    return nullableNumber(value.result,reader);
  }
  if(value===null||value===undefined||value==='')return null;
  return reader(value);
}
function requiredNumber(value, reader, field) {
  const n=nullableNumber(value,reader);
  if(n===null)throw new Error('Thiếu giá trị số bắt buộc: '+field);
  return n;
}
function trainingValue(value){
  const n=nullableNumber(value);
  if(n===null)return null;
  const percent=n<=1?n*100:n;
  if(percent>100)throw new Error('Hệ số học việc phải từ 0 đến 100%.');
  return percent;
}
const readDetailNumber = (value, integer) => typeof integer === 'function' ? integer(value) : integer ? asInteger(value) : asNumber(value);

// Only an actually empty cell is a new-row marker. Never coerce booleans,
// formulas, whitespace or fractional IDs into an existing report identity.
function parseReportId(value, context) {
  if (value === null || value === undefined || value === '') return null;
  const id = typeof value === 'number' ? value :
    typeof value === 'string' && /^[1-9][0-9]*$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`ID báo cáo không hợp lệ (${context}). Hãy kiểm tra file trước khi đồng bộ.`);
  }
  return id;
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
  }
  return value;
}

const same = (a, b) => JSON.stringify(stableValue(a)) === JSON.stringify(stableValue(b));

function normalizeOperationMode(value) {
  const text = asText(value).toUpperCase();
  if (['MACHINE','MÁY','MAY'].includes(text)) return 'MACHINE';
  if (['MANUAL','TAY','THỦ CÔNG','THU CONG'].includes(text)) return 'MANUAL';
  return text || null;
}

function normalizeOperationType(value) {
  const text = asText(value).toUpperCase();
  if (['CUT','CẮT','CAT'].includes(text)) return 'CUT';
  if (['NEST','LỒNG','LONG'].includes(text)) return 'NEST';
  return text || null;
}


const GC_HELPER_SHEET = 'TAY MÁY CẮT LỒNG';

function helperIdentityValue(value, context) {
  // ExcelJS cannot evaluate formulas. Only cached results may identify a row.
  if (value && typeof value === 'object' && ('formula' in value || 'sharedFormula' in value)) {
    if (value.result === undefined || value.result === null || value.result === '') return null;
    value = value.result;
    // Excel evaluates a reference to an empty source ID as zero.
    if (value === 0 && context.includes('ID')) return null;
  }
  return parseReportId(value, context);
}

function gcHelperRowValue(sheet, row) {
  return {
    helperRow: row,
    sourceRow: helperIdentityValue(sheet.getCell(row, 1).value, `sheet phụ dòng ${row}, dòng nguồn`),
    reportId: helperIdentityValue(sheet.getCell(row, 2).value, `sheet phụ dòng ${row}, ID`),
    workerCode: asText(sheet.getCell(row, 3).value),
    shift: asText(sheet.getCell(row, 4).value),
    product: asText(sheet.getCell(row, 5).value),
    operationType: normalizeOperationType(sheet.getCell(row, 6).value),
    operationMode: normalizeOperationMode(sheet.getCell(row, 7).value),
    machine: asText(sheet.getCell(row, 8).value) || null
  };
}

function parseGcHelperSheet(workbook) {
  const sheet = workbook.getWorksheet(GC_HELPER_SHEET);
  if (!sheet) return { sheet: null, byId: new Map(), bySourceRow: new Map() };
  const byId = new Map();
  const bySourceRow = new Map();
  for (let row = 4; row <= sheet.rowCount; row += 1) {
    const item = gcHelperRowValue(sheet, row);
    if (item.reportId > 0) {
      if (byId.has(item.reportId)) throw new Error(`Sheet phụ chứa ID báo cáo trùng: ${item.reportId}`);
      byId.set(item.reportId, item);
    }
    if (item.sourceRow > 0) {
      if (bySourceRow.has(item.sourceRow)) throw new Error(`Sheet phụ chứa dòng nguồn trùng: ${item.sourceRow}`);
      bySourceRow.set(item.sourceRow, item);
    }
  }
  return { sheet, byId, bySourceRow };
}

function gcMissingFields(operationType, operationMode, machine) {
  const missing = [];
  if (!['CUT','NEST'].includes(operationType || '')) missing.push('Loại thao tác (CẮT/LỒNG)');
  if (!['MANUAL','MACHINE'].includes(operationMode || '')) missing.push('Chế độ (TAY/MÁY)');
  if (operationMode === 'MACHINE' && !asText(machine)) missing.push('Máy');
  return missing;
}

function helperDisplayType(value) { return value === 'CUT' ? 'CẮT' : value === 'NEST' ? 'LỒNG' : ''; }
function helperDisplayMode(value) { return value === 'MACHINE' ? 'MÁY' : value === 'MANUAL' ? 'TAY' : ''; }

function upsertGcHelperRow(helper, { sourceRow, reportId, workerCode, shift, product, operationType, operationMode, machine }) {
  if (!helper.sheet) return false;
  let item = reportId > 0 ? helper.byId.get(reportId) : helper.bySourceRow.get(sourceRow);
  if (item && item.reportId > 0 && item.reportId !== reportId) item = null;
  let row = item?.helperRow;
  if (!row) row = Math.max(4, helper.sheet.rowCount + 1);
  const currentType = item?.operationType || operationType || null;
  const currentMode = item?.operationMode || operationMode || null;
  const currentMachine = item?.machine || machine || null;
  const missing = gcMissingFields(currentType, currentMode, currentMachine);
  const values = [sourceRow, reportId > 0 ? reportId : '', workerCode, shift, product, helperDisplayType(currentType), helperDisplayMode(currentMode), currentMachine || '', missing.length ? 'THIẾU THÔNG TIN' : 'ĐỦ THÔNG TIN', missing.join(', ')];
  const beforeValues = values.map((_, index) => helper.sheet.getCell(row, index + 1).value);
  values.forEach((value, index) => {
    const cell = helper.sheet.getCell(row, index + 1);
    const previous = cell.value;
    // Retain formula-driven identity/status and existing editable formulas.
    // Their results are recalculated by Excel, not by the importer.
    if (previous && typeof previous === 'object' && ('formula' in previous || 'sharedFormula' in previous)) return;
    if (!same(previous, value)) cell.value = value;
  });
  helper.sheet.getCell(row, 6).dataValidation = { type: 'list', allowBlank: true, formulae: ['"CẮT,LỒNG"'] };
  helper.sheet.getCell(row, 7).dataValidation = { type: 'list', allowBlank: true, formulae: ['"TAY,MÁY"'] };
  const updated = gcHelperRowValue(helper.sheet, row);
  if (updated.reportId > 0) helper.byId.set(updated.reportId, updated);
  if (updated.sourceRow > 0) helper.bySourceRow.set(updated.sourceRow, updated);
  return !item || !same(beforeValues, values.map((_, index) => helper.sheet.getCell(row, index + 1).value));
}

function excelDateToIso(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y=value.getFullYear(), m=String(value.getMonth()+1).padStart(2,'0'), d=String(value.getDate()).padStart(2,'0');
    return `${y}-${m}-${d}`;
  }
  const text=asText(value);
  let m=text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m=text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function parseMeta(workbook) {
  const metaSheet = workbook.getWorksheet('_KTC_SYNC');
  if (!metaSheet) return null;
  let config;
  try { config = JSON.parse(String(metaSheet.getCell('A1').value || '')); } catch { return null; }
  if (!config?.sheetName || !Array.isArray(config?.columns)) return null;
  if (String(config.version || '') !== EXCEL_SYNC_CONTRACT_VERSION) {
    const error = new Error('File Excel đang dùng contract cũ. Hãy chạy Bước 1: Cập nhật Excel từ DB trước khi cập nhật DB từ Excel.');
    error.code = 'EXCEL_SYNC_CONTRACT_OUTDATED';
    throw error;
  }
  const reports = new Map();
  for (let row = 3; row <= metaSheet.rowCount; row += 1) {
    const id = parseReportId(metaSheet.getCell(row, 1).value, `metadata dòng ${row}`);
    if (id === null) continue;
    if (reports.has(id)) throw new Error(`Metadata Excel chứa ID báo cáo trùng: ${id}. Hãy kiểm tra file trước khi đồng bộ.`);
    let original;
    try { original = JSON.parse(String(metaSheet.getCell(row, 4).value || '')); } catch {}
    if (!original || typeof original !== 'object' || Array.isArray(original) || !Object.keys(original).length) {
      throw new Error(`Thiếu snapshot gốc của báo cáo ${id}. Không thể đồng bộ an toàn.`);
    }
    reports.set(id, {
      expectedUpdatedAt: metaSheet.getCell(row, 2).value || null,
      operationMode: asText(metaSheet.getCell(row, 3).value).toUpperCase(),
      original
    });
  }
  return { config, reports };
}

function currentByKey(sheet, row, columns) {
  const output = {};
  for (const col of columns) output[col.key] = sheet.getCell(row, col.index).value;
  return output;
}

function detailColumns(columns, prefix) {
  return columns.filter((col) => col.key.startsWith(prefix) && Number.isInteger(Number(col.typeId)) && Number(col.typeId) > 0);
}

function normalizeDetailList(items, idField, valueField, integer = false) {
  return (Array.isArray(items) ? items : [])
    .map((item) => ({
      [idField]: Number(item?.[idField]),
      [valueField]: readDetailNumber(item?.[valueField], integer)
    }))
    .filter((item) => Number.isInteger(item[idField]) && item[idField] > 0 && item[valueField] > 0)
    .sort((a, b) => a[idField] - b[idField]);
}

function mergeEditableDetails(current, columns, prefix, originalItems, idField, valueField, integer = false) {
  const editableColumns = detailColumns(columns, prefix);
  const editableIds = new Set(editableColumns.map((col) => Number(col.typeId)));

  // Preserve DB details that are NOT represented by a column in this workbook.
  // Missing Excel columns mean "not editable here", not "delete from DB".
  const preserved = normalizeDetailList(originalItems, idField, valueField, integer)
    .filter((item) => !editableIds.has(item[idField]));

  // For represented columns, Excel is authoritative: zero/blank removes that represented detail.
  const edited = editableColumns
    .map((col) => ({
      [idField]: Number(col.typeId),
      [valueField]: readDetailNumber(current[col.key], integer)
    }))
    .filter((item) => item[valueField] > 0);

  return [...preserved, ...edited].sort((a, b) => a[idField] - b[idField]);
}

function normalizeEditable(current, columns, operationMode, original = {}, processCode) {
  const readQuantity = quantityReader(processCode);
  const has = key => Object.prototype.hasOwnProperty.call(current, key);
  const preserve = (key, value, fallback) => has(key) ? value : fallback;
  // Excel Import/Sync phải so sánh cùng một contract field cho cả TAY và MÁY.
  // Trước đây MACHINE return sớm nên thay đổi SL OK / TG thực tế / SP / NG / trừ giờ
  // không bao giờ được phát hiện và Import Center báo sai "không có thay đổi".
  return {
    work_date: excelDateToIso(current.workDate) || original.work_date || null,
    shift: preserve('shift', asText(current.shift), original.shift),
    operation_type: preserve('operationType', normalizeOperationType(current.operationType), original.operation_type),
    operation_mode: preserve('operationMode', normalizeOperationMode(current.operationMode) || operationMode || null, original.operation_mode),
    machine_no: preserve('machine', asText(current.machine) || null, original.machine_no),
    product_name: preserve('product', asText(current.product) || null, original.product_name),
    training_percent: preserve('training', trainingValue(current.training), original.training_percent),
    actual_time: preserve('actualTime', nullableNumber(current.actualTime), original.actual_time),
    tt_ok: preserve('ok', nullableNumber(current.ok,readQuantity), original.tt_ok),
    note: preserve('note', asText(current.note), original.note),
    deductions: mergeEditableDetails(current, columns, 'deduction:', original.deductions, 'deduction_type_id', 'hours', false),
    defects: mergeEditableDetails(current, columns, 'defect:', original.defects, 'defect_type_id', 'quantity', readQuantity)
  };
}

function comparable(patch, processCode) {
  const output = { ...patch };
  if (Object.prototype.hasOwnProperty.call(output, 'deductions')) {
    output.deductions = normalizeDetailList(output.deductions, 'deduction_type_id', 'hours', false);
  }
  if (Object.prototype.hasOwnProperty.call(output, 'defects')) {
    output.defects = normalizeDetailList(output.defects, 'defect_type_id', 'quantity', quantityReader(processCode));
  }
  return stableValue(output);
}

function fieldValue(key, value, processCode) {
  // Compare text fields using their own canonical contract, including legacy
  // exported_values that stored absent unmapped text as an empty string.
  if (key === 'operation_type') return normalizeOperationType(value);
  if (key === 'operation_mode') return normalizeOperationMode(value);
  if (key === 'machine_no' || key === 'product_name') return asText(value) || null;
  if (key === 'note' || key === 'shift') return asText(value);
  if (key === 'tt_ok') return nullableNumber(value,quantityReader(processCode));
  if (key === 'actual_time' || key === 'training_percent') return nullableNumber(value);
  if (key === 'deductions') return normalizeDetailList(value, 'deduction_type_id', 'hours', false);
  if (key === 'defects') return normalizeDetailList(value, 'defect_type_id', 'quantity', quantityReader(processCode));
  return value;
}

async function readExcelChanges(filePath, { readOnly = false } = {}) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const meta = parseMeta(workbook);
  if (!meta) return { managed: false, changes: [] };
  const readQuantity = quantityReader(meta.config.processCode);
  const sheet = workbook.getWorksheet(meta.config.sheetName);
  if (!sheet) throw Object.assign(new Error(`Không tìm thấy sheet dữ liệu ${meta.config.sheetName}`), { code: 'EXCEL_SYNC_LAYOUT_INCOMPATIBLE' });
  const gcHelper = meta.config.processCode === 'GC' ? parseGcHelperSheet(workbook) : null;
  let helperDirty = false;
  const idColumn = meta.config.columns.find((col) => col.key === 'id');
  if (!idColumn) throw Object.assign(new Error('Workbook thiếu cột ID để đồng bộ DB'), { code: 'EXCEL_SYNC_LAYOUT_INCOMPATIBLE' });

  const extraColumns = meta.config.columns.filter((col) => col.key.startsWith('extra:'));
  const sourceFileName = path.basename(filePath);
  const { WORKBOOK1_FORMS, FORMS } = require('./originalProcessExcelTemplate.cjs');
  const workbook1Form = WORKBOOK1_FORMS[meta.config.processCode];
  const originalForm = FORMS[meta.config.processCode];
  const firstScanRow = workbook1Form?.sheet === sheet.name
    ? workbook1Form.first - 1
    : originalForm?.sheet === sheet.name ? originalForm.first : 6;
  const rowById = new Map();
  const populatedBlankIdRows = [];
  const rowDate = new Map();
  let activeDate = null;
  for (let row = firstScanRow; row <= sheet.rowCount; row += 1) {
    const first = sheet.getCell(row, 1).value;
    const parsedDate = excelDateToIso(first);
    if (parsedDate && !Number.isInteger(Number(first))) { activeDate = parsedDate; continue; }
    const stt = Number(first);
    if (!Number.isInteger(stt) || stt <= 0) continue;
    const id = parseReportId(sheet.getCell(row, idColumn.index).value, `dòng ${row}`);
    if (id !== null) {
      if (!meta.reports.has(id)) throw new Error(`ID báo cáo ${id} tại dòng ${row} không có trong metadata Excel.`);
      if (rowById.has(id)) throw new Error(`Excel chứa nhiều dòng cùng ID báo cáo ${id}. Hãy kiểm tra file trước khi đồng bộ.`);
      rowById.set(id, row);
    } else {
      const current = currentByKey(sheet, row, meta.config.columns);
      if ([current.workerCode, current.product, current.shift].some(value => asText(value))) populatedBlankIdRows.push(row);
    }
    if (activeDate) rowDate.set(row, activeDate);
  }

  // A missing exported ID together with a populated blank-ID row is ambiguous:
  // the user may have cleared an existing ID, not created a new report.
  // Deleted rows alone never request DB deletion.
  if (populatedBlankIdRows.length && [...meta.reports.keys()].some(id => !rowById.has(id))) {
    throw new Error('Có dòng thiếu ID và báo cáo gốc không còn trong Excel. Không thể phân biệt báo cáo mới với báo cáo bị xóa ID. Hãy cập nhật Excel từ DB hoặc khôi phục ID trước khi đồng bộ.');
  }

  const labels = {
    work_date: 'Ngày báo cáo', shift: 'Ca', operation_type: 'Loại thao tác', operation_mode: 'Chế độ', machine_no: 'Máy', product_name: 'Sản phẩm', training_percent: '% học việc',
    actual_time: 'TG thực tế', tt_ok: 'SL OK', note: 'Ghi chú', deductions: 'Trừ giờ', defects: 'NG chi tiết'
  };
  const changes = [];
  for (const [id, reportMeta] of meta.reports.entries()) {
    const row = rowById.get(id);
    if (!row) continue; // Không dùng Excel để xóa báo cáo; xóa phải qua UI có audit reason.
    const current = currentByKey(sheet, row, meta.config.columns);
    current.workDate = rowDate.get(row) || null;
    const originalWorkerCode = asText(reportMeta.original.worker_code);
    if (!originalWorkerCode) {
      throw new Error(`Thiếu mã NV trong snapshot gốc của báo cáo ${id}. Hãy cập nhật Excel từ DB trước khi đồng bộ.`);
    }
    if (asText(current.workerCode) !== originalWorkerCode) {
      throw new Error(`Mã NV tại dòng ${row} không khớp snapshot gốc của báo cáo ${id}. Không thể đồng bộ an toàn.`);
    }
    const helperItem = gcHelper ? gcHelper.byId.get(id) : null;
    if (helperItem && helperItem.workerCode && helperItem.workerCode !== asText(current.workerCode)) {
      throw new Error(`Mã NV sheet phụ không khớp báo cáo ${id}.`);
    }
    if (helperItem?.operationType) current.operationType = helperDisplayType(helperItem.operationType);
    if (helperItem?.operationMode) current.operationMode = helperDisplayMode(helperItem.operationMode);
    if (helperItem?.machine) current.machine = helperItem.machine;
    // Dùng cùng snapshot gốc cho mọi operation mode. Máy vẫn có các field tổng hợp
    // (SL OK, TG thực tế, NG, trừ giờ...) cần được phát hiện khi manager sửa Excel.
    const original = {
      work_date: excelDateToIso(reportMeta.original.work_date) || rowDate.get(row) || null,
      shift: asText(reportMeta.original.shift),
      operation_type: normalizeOperationType(reportMeta.original.operation_type),
      operation_mode: normalizeOperationMode(reportMeta.original.operation_mode),
      machine_no: asText(reportMeta.original.machine_no) || null,
      product_name: asText(reportMeta.original.product_name) || null,
      training_percent: nullableNumber(reportMeta.original.training_percent),
      actual_time: nullableNumber(reportMeta.original.actual_time),
      tt_ok: nullableNumber(reportMeta.original.tt_ok,readQuantity),
      note: asText(reportMeta.original.note),
      deductions: normalizeDetailList(reportMeta.original.deductions, 'deduction_type_id', 'hours', false),
      defects: normalizeDetailList(reportMeta.original.defects, 'defect_type_id', 'quantity', readQuantity)
    };
    if (gcHelper) {
      helperDirty = upsertGcHelperRow(gcHelper, { sourceRow: row, reportId: id, workerCode: asText(current.workerCode), shift: asText(current.shift || original.shift), product: asText(current.product || original.product_name), operationType: normalizeOperationType(current.operationType) || normalizeOperationType(original.operation_type), operationMode: normalizeOperationMode(current.operationMode) || normalizeOperationMode(original.operation_mode), machine: asText(current.machine || original.machine_no) || null }) || helperDirty;
    }
    const candidate = normalizeEditable(current, meta.config.columns, normalizeOperationMode(current.operationMode) || reportMeta.operationMode, original, meta.config.processCode);

    const preview = [];
    const changedPatch = {};
    // Compare against the actual exported presentation, not merely the DB
    // snapshot. Template-derived values can legitimately differ from DB.
    const exported = reportMeta.original.exported_values;
    const baseline = exported && typeof exported === 'object' && !Array.isArray(exported)
      ? { ...original, ...exported } : original;

    for (const [key, afterRaw] of Object.entries(candidate)) {
      if (!isExcelMutableField(key)) continue;
      const beforeRaw = baseline[key];
      const before = fieldValue(key, beforeRaw, meta.config.processCode);
      const after = fieldValue(key, afterRaw, meta.config.processCode);
      if (!same(before, after)) {
        if (['actual_time','tt_ok','training_percent'].includes(key) && after===null) throw new Error('Thiếu giá trị số bắt buộc: '+key);
        changedPatch[key] = afterRaw;
        preview.push({ field: key, label: labels[key] || key, before, after });
      }
    }

    // Never send a report merely because object key order / enriched metadata differs.
    // A report is editable only when at least one concrete field has a real before -> after diff.
    if (!preview.length) continue;

    const expectedVersion = reportMeta.expectedUpdatedAt;
    if (!(typeof expectedVersion === 'string' || expectedVersion instanceof Date) ||
        !Number.isFinite(new Date(expectedVersion).getTime())) {
      throw new Error(`Báo cáo ${id} thiếu phiên bản hợp lệ. Hãy cập nhật Excel từ DB trước khi đồng bộ.`);
    }
    changes.push({
      id,
      expected_updated_at: reportMeta.expectedUpdatedAt,
      patch: changedPatch,
      preview,
      source: { file: sourceFileName, sheet: meta.config.sheetName, process_code: meta.config.processCode }
    });
  }
  // Blank ID + real worker/product data means a manager intentionally added a new Excel row.
  // It is sent as CREATE and the backend remains authoritative for validation/calculation.
  for (let row = firstScanRow; row <= sheet.rowCount; row += 1) {
    // Chỉ coi dòng có STT số nguyên dương là dòng báo cáo mới.
    // Điều này loại bỏ dòng ngày, dòng TỔNG CỘNG và các dòng công thức/trang trí.
    const stt = Number(sheet.getCell(row, 1).value);
    if (!Number.isInteger(stt) || stt <= 0) continue;
    const id = parseReportId(sheet.getCell(row, idColumn.index).value, `dòng ${row}`);
    if (id !== null) continue;
    const current = currentByKey(sheet, row, meta.config.columns);
    const workerCode = asText(current.workerCode);
    const productName = asText(current.product);
    const shift = asText(current.shift);
    if (!workerCode && !productName && !shift) continue;
    if (!workerCode || !productName || !shift) {
      changes.push({
        create: true, id: null, row,
        invalid: true,
        error: 'Dòng mới phải có Mã NV, Ca và Mã SP.',
        preview: [],
        source: { file: sourceFileName, sheet: meta.config.sheetName, process_code: meta.config.processCode, row }
      });
      continue;
    }
    const sourceHelperItem = gcHelper ? gcHelper.bySourceRow.get(row) : null;
    const helperItem = sourceHelperItem && !(sourceHelperItem.reportId > 0) ? sourceHelperItem : null;
    if (helperItem && (
      (helperItem.workerCode && helperItem.workerCode !== workerCode) ||
      (helperItem.shift && helperItem.shift !== shift) ||
      (helperItem.product && helperItem.product !== productName)
    )) throw new Error(`Thông tin sheet phụ không khớp dòng mới ${row}.`);
    const operationMode = normalizeOperationMode(helperItem?.operationMode || current.operationMode) || null;
    const operationType = normalizeOperationType(helperItem?.operationType || current.operationType);
    const selectedMachine = asText(helperItem?.machine || current.machine) || null;
    if (meta.config.processCode === 'GC') {
      const missing = gcMissingFields(operationType, operationMode, selectedMachine);
      if (gcHelper) helperDirty = upsertGcHelperRow(gcHelper, { sourceRow: row, reportId: 0, workerCode, shift, product: productName, operationType, operationMode, machine: selectedMachine }) || helperDirty;
      if (missing.length) {
        changes.push({ create: true, id: null, row, invalid: true, error: `Dòng mới CẮT/LỒNG thiếu: ${missing.join(', ')}. Hãy bổ sung trong sheet ${GC_HELPER_SHEET}.`, preview: [
          { field: 'worker_code', label: 'Mã NV', before: null, after: workerCode },
          { field: 'product_name', label: 'Sản phẩm', before: null, after: productName }
        ], source: { file: sourceFileName, sheet: meta.config.sheetName, process_code: meta.config.processCode, row } });
        continue;
      }
    }
    const deductions = mergeEditableDetails(current, meta.config.columns, 'deduction:', [], 'deduction_type_id', 'hours', false);
    const defects = mergeEditableDetails(current, meta.config.columns, 'defect:', [], 'defect_type_id', 'quantity', readQuantity);
    const trainingRaw = trainingValue(current.training);
    const extraData = {};
    for (const col of extraColumns) {
      const key = col.key.slice('extra:'.length);
      const value = current[col.key];
      if (value !== null && value !== undefined && asText(value) !== '') extraData[key] = value instanceof Date ? excelDateToIso(value) : value;
    }
    const createData = {
      worker_code: workerCode,
      process_code: meta.config.processCode,
      work_date: rowDate.get(row) || null,
      shift,
      operation_type: operationType,
      operation_mode: operationMode,
      machine_no: selectedMachine,
      product_name: productName,
      training_percent: trainingRaw === null ? 100 : trainingRaw,
      actual_time: requiredNumber(current.actualTime,asNumber,'actual_time'),
      tt_ok: requiredNumber(current.ok,readQuantity,'tt_ok'),
      note: asText(current.note),
      deductions,
      defects,
      extra_data: extraData
    };
    changes.push({
      create: true,
      id: null,
      row,
      data: createData,
      preview: [
        { field: 'worker_code', label: 'Mã NV', before: null, after: workerCode },
        { field: 'work_date', label: 'Ngày báo cáo', before: null, after: createData.work_date },
        { field: 'shift', label: 'Ca', before: null, after: shift },
        { field: 'operation_type', label: 'Loại thao tác', before: null, after: operationType },
        { field: 'operation_mode', label: 'Chế độ', before: null, after: operationMode },
        { field: 'machine_no', label: 'Máy', before: null, after: createData.machine_no },
        { field: 'product_name', label: 'Sản phẩm', before: null, after: productName },
        { field: 'actual_time', label: 'TG thực tế', before: null, after: createData.actual_time },
        { field: 'tt_ok', label: 'SL OK', before: null, after: createData.tt_ok }
      ].filter((item) => item.after !== null && item.after !== ''),
      source: { file: sourceFileName, sheet: meta.config.sheetName, process_code: meta.config.processCode, row }
    });
  }

  let helperUpdated = false;
  let helperUpdateError = null;
  if (!readOnly && helperDirty && gcHelper?.sheet) {
    try { await workbook.xlsx.writeFile(filePath); helperUpdated = true; }
    catch (error) { helperUpdateError = error?.message || 'Không thể ghi sheet TAY MÁY CẮT LỒNG'; }
  }
  return { managed: true, changes, generatedAt: meta.config.generatedAt, yearMonth: meta.config.yearMonth || null, helperUpdated, helperUpdateError };
}

module.exports = {
  readExcelChanges,
  _private: {
    parseMeta,
    parseReportId,
    normalizeEditable,
    currentByKey,
    comparable,
    stableValue,
    same,
    normalizeDetailList,
    mergeEditableDetails,
    fieldValue,
    normalizeOperationMode,
    normalizeOperationType,
    excelDateToIso,
    parseGcHelperSheet, gcMissingFields, upsertGcHelperRow
  }
};
