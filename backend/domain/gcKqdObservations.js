'use strict';

// V1 observations are separate from NG. Historical KQD defect rows are never
// reclassified. Final KQD remains an ordinary persisted NG detail.
const KEY = 'gc_kqd_first_v1';
const { normalizeOperationType } = require('../utils/productionOperationNormalization');
const isGcNest = (processCode, operationType) => String(processCode || '').trim().toUpperCase() === 'GC' && normalizeOperationType(operationType) === 'NEST';
const identity = (machine, product) => JSON.stringify([String(machine || '').trim().toUpperCase(), String(product || '').trim().toUpperCase()]);
function invalid(message) {
  return Object.assign(new Error(message), { status: 422, code: 'GC_KQD_OBSERVATION_INVALID', isPublic: true });
}
function normalizeFirstObservations(extra, processCode, operationType, lines, productName) {
  if (!Object.prototype.hasOwnProperty.call(extra || {}, KEY)) return extra;
  const rows = extra[KEY];
  if (!isGcNest(processCode, operationType)) throw invalid('KQD lần 1 chỉ áp dụng cho Gia công Lồng');
  if (!Array.isArray(rows) || rows.length > 100) throw invalid('Danh sách KQD lần 1 không hợp lệ');
  const allowed = new Map();
  for (const line of lines.length ? lines : [{ machine_code: '', product_code: productName }]) {
    const key = identity(line.machine_code, line.product_code);
    if (allowed.has(key)) throw invalid('Không thể xác định duy nhất dòng máy và mã sản phẩm KQD');
    allowed.set(key, line);
  }
  const seen = new Set();
  const normalized = rows.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw invalid('Dòng KQD lần 1 không hợp lệ');
    const key = identity(row.machine_code, row.product_code);
    const line = allowed.get(key);
    if (!line || !String(line.product_code || '').trim() || seen.has(key)) throw invalid('KQD lần 1 phải khớp duy nhất máy và mã sản phẩm báo cáo');
    seen.add(key);
    if (typeof row.quantity !== 'number' || !Number.isSafeInteger(row.quantity) || row.quantity < 0 || row.quantity > 100000000) throw invalid('KQD lần 1 phải là số nguyên không âm');
    return { machine_code: String(line.machine_code || '').trim(), product_code: String(line.product_code).trim(), quantity: row.quantity };
  });
  return { ...extra, [KEY]: normalized };
}
function observationsForLines(extra, lines) {
  if (!Object.prototype.hasOwnProperty.call(extra || {}, KEY)) return extra;
  const allowed = new Set(lines.map(line => identity(line.machine_code, line.product_code)));
  return { ...extra, [KEY]: extra[KEY].filter(row => allowed.has(identity(row.machine_code, row.product_code))) };
}
// Only explicitly versioned observations are treated as first-pass counts.
// Never infer first-pass quantities from historical defect codes or legacy columns.
function readFirstObservationQuantity(extra) {
  if (typeof extra === 'string') {
    try { extra = JSON.parse(extra); } catch { return null; }
  }
  const rows = extra?.[KEY];
  if (!Array.isArray(rows)) return null;
  let total = 0;
  for (const row of rows) {
    if (!Number.isSafeInteger(row?.quantity) || row.quantity < 0 || row.quantity > 100000000) return null;
    total += row.quantity;
  }
  return Number.isSafeInteger(total) ? total : null;
}
// Only new or changed observations require current eligibility. An unchanged
// historical observation remains valid after the product master is disabled.
async function validateFirstObservationEligibility(extra, processId, query, previous = {}) {
  const rows = extra?.[KEY];
  if (!Array.isArray(rows) || !rows.length) return;
  const old = new Map((Array.isArray(previous?.[KEY]) ? previous[KEY] : []).map(row => [identity(row.machine_code,row.product_code),row.quantity]));
  const codes = [...new Set(rows.filter(row => old.get(identity(row.machine_code,row.product_code)) !== row.quantity).map(row => String(row.product_code).trim().toUpperCase()))];
  if (!codes.length) return;
  const enabledRows = await query(
    `SELECT DISTINCT UPPER(TRIM(product_code)) AS product_code FROM product_standards
      WHERE process_id=? AND status='active' AND gc_kqd_first_enabled=1
        AND UPPER(TRIM(product_code)) IN (${codes.map(() => '?').join(',')})`, [Number(processId), ...codes]);
  const enabled = new Set(enabledRows.map(row => String(row.product_code).trim().toUpperCase()));
  const disabled = codes.filter(code => !enabled.has(code));
  if (disabled.length) throw Object.assign(new Error('Mã sản phẩm chưa được bật KQD lần 1: '+disabled.join(', ')), {status:422,code:'GC_KQD_PRODUCT_NOT_ENABLED',isPublic:true});
}
async function mergeFirstObservationEdit({previous, incoming, processCode, processId, operationType, lines, productName, query}) {
  const {parseExtraData} = require('../../shared/productionMetricPrimitives.cjs');
  const old = parseExtraData(previous,true);
  const patch = parseExtraData(incoming,true);
  const merged = {...old,...patch};
  if (!Object.prototype.hasOwnProperty.call(merged,KEY)) return merged;
  const previousRows = Object.prototype.hasOwnProperty.call(old,KEY) ? old[KEY] : [];
  if (!Array.isArray(previousRows)) throw invalid('Dữ liệu KQD lần 1 lịch sử không hợp lệ');
  const requestedRows = Object.prototype.hasOwnProperty.call(patch,KEY) ? patch[KEY] : [];
  if (!Array.isArray(requestedRows) || requestedRows.length > 100) throw invalid('Danh sách KQD lần 1 không hợp lệ');
  // Patch by machine/product identity, never replace the entire observation list.
  // Missing/empty arrays preserve historical values; zero is a valid count.
  // An explicit {machine_code, product_code, delete:true} removes exactly one
  // existing observation, provided its product is still enabled.
  const retained = new Map();
  for (const row of previousRows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw invalid('Dữ liệu KQD lần 1 lịch sử không hợp lệ');
    const key = identity(row.machine_code,row.product_code);
    if (retained.has(key)) throw invalid('Dữ liệu KQD lần 1 lịch sử bị trùng');
    retained.set(key,row);
  }
  const seen = new Set();
  const deleted = [];
  for (const row of requestedRows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw invalid('Dòng KQD lần 1 không hợp lệ');
    const key = identity(row.machine_code,row.product_code);
    if (seen.has(key)) throw invalid('Dòng KQD lần 1 bị trùng');
    seen.add(key);
    if (Object.prototype.hasOwnProperty.call(row,'delete')) {
      if (row.delete !== true || Object.prototype.hasOwnProperty.call(row,'quantity') || !retained.has(key)) throw invalid('Yêu cầu xóa KQD lần 1 không hợp lệ');
      deleted.push(retained.get(key));
      retained.delete(key);
    } else {
      retained.set(key,row);
    }
  }
  merged[KEY] = [...retained.values()];
  const normalized = normalizeFirstObservations(merged,processCode,operationType,lines,productName);
  await validateFirstObservationEligibility(normalized,processId,query,old);
  // Deletion is a mutation too: disabling a product must not authorize erasure
  // of its historical observations. No old-value exemption for explicit deletes.
  if (deleted.length) await validateFirstObservationEligibility({[KEY]:deleted},processId,query);
  return normalized;
}
module.exports = { validateFirstObservationEligibility, mergeFirstObservationEdit, normalizeFirstObservations, observationsForLines, readFirstObservationQuantity, isGcNest };
