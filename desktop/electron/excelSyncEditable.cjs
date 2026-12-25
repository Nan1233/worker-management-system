const asText = (value) => {
  if (value && typeof value === 'object' && value.result !== undefined) return asText(value.result);
  if (value && typeof value === 'object' && value.text !== undefined) return asText(value.text);
  return String(value ?? '').trim();
};
const asNumber = (value) => {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'object' && value.result !== undefined) return asNumber(value.result);
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const asInteger = (value) => Math.round(asNumber(value));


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

function currentByKey(sheet, row, columns) {
  const output = {};
  for (const col of columns) output[col.key] = sheet.getCell(row, col.index).value;
  return output;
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

function detailColumns(columns, prefix) {
  return columns.filter((col) => col.key.startsWith(prefix) && Number.isInteger(Number(col.typeId)) && Number(col.typeId) > 0);
}

function normalizeDetailList(items, idField, valueField, integer = false) {
  return (Array.isArray(items) ? items : [])
    .map((item) => ({
      [idField]: Number(item?.[idField]),
      [valueField]: integer ? asInteger(item?.[valueField]) : asNumber(item?.[valueField])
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
      [valueField]: integer ? asInteger(current[col.key]) : asNumber(current[col.key])
    }))
    .filter((item) => item[valueField] > 0);

  return [...preserved, ...edited].sort((a, b) => a[idField] - b[idField]);
}

function normalizeEditable(current, columns, operationMode, original = {}, processCode = '') {
  const trainingRaw = asNumber(current.training);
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
    training_percent: preserve('training', trainingRaw >= 0 && trainingRaw <= 1 ? trainingRaw * 100 : trainingRaw, original.training_percent),
    actual_time: preserve('actualTime', asNumber(current.actualTime), original.actual_time),
    tt_ok: preserve('ok', processCode === 'CAN' ? asNumber(current.ok) : asInteger(current.ok), original.tt_ok),
    note: preserve('note', asText(current.note), original.note),
    deductions: mergeEditableDetails(current, columns, 'deduction:', original.deductions, 'deduction_type_id', 'hours', false),
    defects: mergeEditableDetails(current, columns, 'defect:', original.defects, 'defect_type_id', 'quantity', processCode !== 'CAN')
  };
}

module.exports = { normalizeOperationMode, normalizeOperationType, currentByKey, excelDateToIso, detailColumns, normalizeDetailList, mergeEditableDetails, normalizeEditable };
