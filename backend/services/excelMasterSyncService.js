const { hasPermission } = require('./permissionService');
const db = require('../config/db');
const { assertProcessesScope, getActorProcessScope, scopeError } = require('./processAuthorizationService');
const {
  ENTITY_CONFIGS,
  normalizeRow,
  businessKey,
  validateRows,
  collectWorkbookProcessIds
} = require('./excelMasterSyncValidationService');

function assertSyncActor(actor) {
  if (!Number.isSafeInteger(Number(actor?.id)) || Number(actor?.id) <= 0) {
    throw Object.assign(new Error('Yêu cầu xác thực'), { statusCode: 401, code: 'AUTH_REQUIRED', isPublic: true });
  }
  if (!['admin', 'manager'].includes(String(actor.role || '').trim().toLowerCase())) {
    throw Object.assign(new Error('Không có quyền truy cập chức năng này'), { statusCode: 403, code: 'ROLE_DENIED', isPublic: true });
  }
}
function assertSyncOptionsAllowed(options, actor) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw Object.assign(new Error('Thông tin đồng bộ không hợp lệ'), { statusCode: 400, code: 'MASTER_SYNC_OPTION_INVALID', isPublic: true });
  }
  for (const field of ['allowDeactivate', 'force']) {
    if (options[field] !== undefined && typeof options[field] !== 'boolean') {
      throw Object.assign(new Error('Giá trị ' + field + ' không hợp lệ'), { statusCode: 400, code: 'MASTER_SYNC_OPTION_INVALID', isPublic: true });
    }
  }
  if (String(actor.role).trim().toLowerCase() !== 'admin') {
    if (options.allowDeactivate === true) throw Object.assign(new Error('Chỉ admin được phép ngừng kích hoạt dữ liệu master'), { statusCode: 403, code: 'MASTER_DEACTIVATE_ADMIN_REQUIRED', isPublic: true });
    if (options.force === true) throw Object.assign(new Error('Chỉ admin được phép vượt ngưỡng đồng bộ'), { statusCode: 403, code: 'MASTER_FORCE_ADMIN_REQUIRED', isPublic: true });
  }
}

async function loadExisting(connection, config, processIds, lock = false) {
  if (!processIds.length) return [];
  const placeholders = processIds.map(() => '?').join(',');
  const [rows] = await connection.query(
    `SELECT id, ${config.fields.join(', ')}, status, source_hash FROM ${config.table} WHERE process_id IN (${placeholders})${lock ? ' FOR UPDATE' : ''}`,
    processIds
  );
  return rows;
}

function compareRows(config, validated, existingRows, options = {}) {
  const existing = new Map(existingRows.map((row) => [businessKey(config, normalizeRow(config, row).row), row]));
  const incomingKeys = new Set(validated.valid.map((item) => item.key));
  const changes = [];

  for (const item of validated.valid) {
    const old = existing.get(item.key);
    if (!old) {
      changes.push({ action: 'CREATE', ...item, oldData: null, newData: item.row, changedFields: config.fields });
      continue;
    }
    const normalizedOld = normalizeRow(config, old).row;
    const changedFields = config.fields.filter((field) => String(normalizedOld[field] ?? '') !== String(item.row[field] ?? ''));
    if (String(old.status || '').toLowerCase() !== 'active') {
      changes.push({ action: 'REACTIVATE', ...item, entityId: Number(old.id), oldData: normalizedOld, newData: item.row, changedFields: [...new Set([...changedFields, 'status'])] });
    } else if (changedFields.length) {
      changes.push({ action: 'UPDATE', ...item, entityId: Number(old.id), oldData: normalizedOld, newData: item.row, changedFields });
    } else {
      changes.push({ action: 'UNCHANGED', ...item, entityId: Number(old.id), oldData: normalizedOld, newData: item.row, changedFields: [] });
    }
  }

  if (options.allowDeactivate === true) {
    for (const old of existingRows) {
      const normalizedOld = normalizeRow(config, old).row;
      const key = businessKey(config, normalizedOld);
      if (!incomingKeys.has(key) && String(old.status || '').toLowerCase() === 'active') {
        changes.push({ action: 'DEACTIVATE', key, rowNumber: null, entityId: Number(old.id), oldData: normalizedOld, newData: null, changedFields: ['status'] });
      }
    }
  }
  return changes;
}

function summarize(changes, invalid) {
  const result = { total: changes.length + invalid.length, create: 0, update: 0, deactivate: 0, reactivate: 0, unchanged: 0, invalid: invalid.length };
  for (const change of changes) {
    const key = change.action.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(result, key)) result[key] += 1;
  }
  return result;
}

async function preview(options = {}, actor = null) {
  assertSyncActor(actor);
  assertSyncOptionsAllowed(options, actor);
  const { entityType, rows, allowDeactivate = false } = options;
  if (!(await hasPermission(actor, 'EXCEL_MASTER_SYNC'))) throw Object.assign(new Error('Bạn không có quyền đồng bộ dữ liệu chuẩn từ Excel'), { statusCode:403, code:'PERMISSION_DENIED', isPublic:true });
  const config = ENTITY_CONFIGS[entityType];
  if (!config) throw Object.assign(new Error('Loại dữ liệu đồng bộ không hợp lệ'), { statusCode: 400 });
  const processIds = collectWorkbookProcessIds(rows);
  await assertProcessesScope(actor, processIds, { action: 'EXCEL_MASTER_SYNC_PREVIEW' });
  const validated = validateRows(config, rows);
  const connection = await db.promise().getConnection();
  try {
    const existing = await loadExisting(connection, config, processIds);
    const changes = compareRows(config, validated, existing, { allowDeactivate: allowDeactivate && validated.invalid.length === 0 });
    return { entityType, changes, invalid: validated.invalid, summary: summarize(changes, validated.invalid) };
  } finally {
    connection.release();
  }
}

async function insertBatch(connection, payload, summary, userId) {
  const [result] = await connection.query(
    `INSERT INTO excel_sync_batches
      (file_name, file_hash, entity_type, status, total_rows, created_count, updated_count, deactivated_count, reactivated_count, unchanged_count, invalid_count, performed_by)
     VALUES (?, ?, ?, 'applying', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [payload.fileName || null, payload.fileHash || null, payload.entityType, summary.total, summary.create, summary.update, summary.deactivate, summary.reactivate, summary.unchanged, summary.invalid, userId || null]
  );
  return Number(result.insertId);
}

async function logChange(connection, batchId, entityType, change, sheetName) {
  await connection.query(
    `INSERT INTO excel_sync_logs
      (batch_id, entity_type, entity_id, business_key, action, sheet_name, source_row_number, old_data, new_data, changed_fields, message)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [batchId, entityType, change.entityId || null, change.key, change.action, sheetName || null, change.rowNumber || null,
      change.oldData ? JSON.stringify(change.oldData) : null,
      change.newData ? JSON.stringify(change.newData) : null,
      JSON.stringify(change.changedFields || []), change.message || null]
  );
}

async function apply(payload, actor) {
  assertSyncActor(actor);
  assertSyncOptionsAllowed(payload, actor);
  if (!(await hasPermission(actor, 'EXCEL_MASTER_SYNC'))) throw Object.assign(new Error('Bạn không có quyền đồng bộ dữ liệu chuẩn từ Excel'), { statusCode:403, code:'PERMISSION_DENIED', isPublic:true });
  const config = ENTITY_CONFIGS[payload.entityType];
  if (!config) throw Object.assign(new Error('Loại dữ liệu đồng bộ không hợp lệ'), { statusCode: 400 });
  const processIds = collectWorkbookProcessIds(payload.rows);
  await assertProcessesScope(actor, processIds, { action: 'EXCEL_MASTER_SYNC_PREVIEW' });
  const validated = validateRows(config, payload.rows);
  const connection = await db.promise().getConnection();
  let batchId;
  try {
    await connection.beginTransaction();
    const existing = await loadExisting(connection, config, processIds, true);
    const changes = compareRows(config, validated, existing, { allowDeactivate: payload.allowDeactivate === true && validated.invalid.length === 0 });
    const result = { entityType: payload.entityType, changes, invalid: validated.invalid, summary: summarize(changes, validated.invalid) };
    if (result.invalid.length && (payload.rejectOnInvalid !== false || payload.allowDeactivate === true)) {
      throw Object.assign(new Error(`Có ${result.invalid.length} dòng không hợp lệ; chưa ghi dữ liệu`), {
        statusCode: 422,
        code: 'MASTER_VALIDATION_FAILED',
        details: result
      });
    }
    const activeCount = result.changes.filter((item) => item.action !== 'DEACTIVATE').length;
    const deactivationCount = result.summary.deactivate;
    const threshold = 10;
    if (deactivationCount > 0 && (activeCount === 0 || deactivationCount / activeCount * 100 > threshold) && payload.force !== true) {
      throw Object.assign(new Error(`Số bản ghi ngừng hoạt động vượt ${threshold}%; cần force=true sau khi kiểm tra`), { statusCode: 409, details: result });
    }

    batchId = await insertBatch(connection, payload, result.summary, actor?.id);
    for (const change of result.changes) {
      if (change.action === 'UNCHANGED') {
        await logChange(connection, batchId, payload.entityType, change, payload.sheetName);
        continue;
      }
      if (change.action === 'CREATE') {
        const columns = [...config.fields, 'status', 'source_hash', 'source_updated_at'];
        const values = [...config.fields.map((field) => change.newData[field]), 'active', change.hash, new Date()];
        const [inserted] = await connection.query(
          `INSERT INTO ${config.table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, values
        );
        change.entityId = Number(inserted.insertId);
      } else if (change.action === 'UPDATE' || change.action === 'REACTIVATE') {
        const assignments = config.fields.map((field) => `${field} = ?`);
        const [updated] = await connection.query(
          `UPDATE ${config.table} SET ${assignments.join(', ')}, status = 'active', source_hash = ?, source_updated_at = NOW() WHERE id = ? AND process_id = ?`,
          [...config.fields.map((field) => change.newData[field]), change.hash, change.entityId, change.oldData.process_id]
        );
        if (updated.affectedRows !== 1) throw Object.assign(new Error('Master identity changed during sync'), { statusCode: 409, code: 'MASTER_SYNC_CONFLICT' });
      } else if (change.action === 'DEACTIVATE') {
        const [updated] = await connection.query(`UPDATE ${config.table} SET status = 'inactive', source_updated_at = NOW() WHERE id = ? AND process_id = ?`, [change.entityId, change.oldData.process_id]);
        if (updated.affectedRows !== 1) throw Object.assign(new Error('Master identity changed during sync'), { statusCode: 409, code: 'MASTER_SYNC_CONFLICT' });
      }
      await logChange(connection, batchId, payload.entityType, change, payload.sheetName);
    }
    await connection.query(`UPDATE excel_sync_batches SET status = 'completed', completed_at = NOW() WHERE id = ?`, [batchId]);
    await connection.commit();
    return { batchId, ...result };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function listBatches(limit = 50, actor = null) {
  assertSyncActor(actor);
  if (!(await hasPermission(actor, 'EXCEL_MASTER_SYNC'))) throw Object.assign(new Error('Bạn không có quyền đồng bộ dữ liệu chuẩn từ Excel'), { statusCode: 403, code: 'PERMISSION_DENIED', isPublic: true });
  const parsedLimit = Number(limit);
  const safeLimit = Number.isSafeInteger(parsedLimit) && parsedLimit > 0 ? Math.min(200, parsedLimit) : 50;
  if (String(actor.role).trim().toLowerCase() === 'admin') {
    const [rows] = await db.promise().query('SELECT * FROM excel_sync_batches ORDER BY id DESC LIMIT ?', [safeLimit]);
    return rows;
  }
  const scope = await getActorProcessScope(actor, db);
  if (!scope.processIds?.size) return [];
  const [batches] = await db.promise().query('SELECT * FROM excel_sync_batches WHERE performed_by=? ORDER BY id DESC LIMIT ?', [Number(actor.id), safeLimit]);
  if (!batches.length) return [];
  const batchIds = batches.map(row => row.id);
  const [logs] = await db.promise().query(
    'SELECT batch_id, old_data, new_data FROM excel_sync_logs WHERE batch_id IN (' + batchIds.map(() => '?').join(',') + ')',
    batchIds
  );
  const grouped = new Map();
  for (const log of logs) {
    const key = String(log.batch_id);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(log);
  }
  return batches.filter(batch => {
    try {
      return processIdsFromSyncLogRows(grouped.get(String(batch.id))).every(id => scope.processIds.has(id));
    } catch (error) {
      if (error.code !== 'PROCESS_SCOPE_FORBIDDEN') throw error;
      return false;
    }
  });
}

function processIdsFromSyncLogRows(rows) {
  const ids = new Set();
  const deny = () => scopeError('Không xác định được đầy đủ công đoạn của lịch sử đồng bộ');
  if (!Array.isArray(rows) || !rows.length) throw deny();
  for (const row of rows) {
    let found = false;
    for (const raw of [row?.old_data, row?.new_data]) {
      if (raw === null || raw === undefined) continue;
      let parsed;
      try { parsed = typeof raw === 'string' ? JSON.parse(raw) : raw; }
      catch (_) { throw deny(); }
      const value = parsed?.process_id;
      const id = Number(value);
      if (!parsed || Array.isArray(parsed) || !['number','string'].includes(typeof value) || !Number.isSafeInteger(id) || id <= 0) throw deny();
      ids.add(id);
      found = true;
    }
    if (!found) throw deny();
  }
  return [...ids];
}

async function getBatchLogs(batchId, actor = null, pagination = null) {
  assertSyncActor(actor);
  if (!(await hasPermission(actor, 'EXCEL_MASTER_SYNC'))) throw Object.assign(new Error('Bạn không có quyền đồng bộ dữ liệu chuẩn từ Excel'), { statusCode: 403, code: 'PERMISSION_DENIED', isPublic: true });
  const id = Number(batchId);
  if (!Number.isSafeInteger(id) || id <= 0) throw Object.assign(new Error('ID lịch sử không hợp lệ'), { statusCode: 400, code: 'MASTER_SYNC_BATCH_INVALID', isPublic: true });
  if (String(actor?.role || '').trim().toLowerCase() !== 'admin') {
    const actorId = Number(actor?.id);
    const [batchRows] = await db.promise().query('SELECT id, performed_by FROM excel_sync_batches WHERE id=? LIMIT 1', [id]);
    if (!batchRows.length || Number(batchRows[0].performed_by) !== actorId) {
      const error = new Error('Không có quyền xem lịch sử đồng bộ này');
      error.statusCode = 403; error.code = 'PROCESS_SCOPE_FORBIDDEN'; throw error;
    }
  }
  const [rows] = await db.promise().query('SELECT * FROM excel_sync_logs WHERE batch_id = ? ORDER BY id', [id]);
  if (actor && String(actor?.role || '').trim().toLowerCase() !== 'admin') {
    await assertProcessesScope(actor, processIdsFromSyncLogRows(rows), { action: 'EXCEL_MASTER_SYNC_HISTORY' });
  }
  if (pagination !== null) {
    const page = Number(pagination.page ?? 1);
    const pageSize = Number(pagination.pageSize ?? 100);
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 200 || !Number.isSafeInteger((page - 1) * pageSize)) {
      throw Object.assign(new Error('Tham số phân trang không hợp lệ'), { statusCode: 400, code: 'MASTER_SYNC_PAGINATION_INVALID', isPublic: true });
    }
    const offset = (page - 1) * pageSize;
    return { rows: rows.slice(offset, offset + pageSize), pagination: { page, page_size: pageSize, total: rows.length, total_pages: Math.ceil(rows.length / pageSize) } };
  }
  return rows;
}

module.exports = { ENTITY_CONFIGS, preview, apply, listBatches, getBatchLogs };
