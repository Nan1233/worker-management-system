const bcrypt = require('bcrypt');
const crypto = require('node:crypto');
const ExcelJS = require('exceljs');
const db = require('../config/db');
const { clearWorkerProfile } = require('../utils/workerProfileCache');
const { deleteCachedAuthUser } = require('../utils/authUserCache');
const { revokeAllUserFamilies } = require('../services/refreshSessionService');

const ROLE_CREATE_RULES = {
  admin: ['manager', 'lead', 'worker'],
  admin_ops: ['lead', 'worker'],
  manager: ['lead', 'worker'],
  lead: ['worker'],
};
const manageableRoles = (role) => ROLE_CREATE_RULES[role] || [];
const normalizeStatus = (value) => value === 'inactive' ? 'inactive' : 'active';
const normalizeProcessIds = (value) => [...new Set((Array.isArray(value) ? value : [])
  .map(Number).filter((id) => Number.isInteger(id) && id > 0))];

// TiDB/Cloudflare's mysql-compatible driver does not expand mysql2's
// object-placeholder form (`UPDATE table SET ?`). Build the SET clause
// explicitly so objects are never serialized as "[object Object]".
function buildUpdateSet(payload) {
  const entries = Object.entries(payload || {});
  if (!entries.length) return null;
  return {
    sql: entries.map(([field]) => `\`${field.replace(/`/g, '``')}\`=?`).join(','),
    values: entries.map(([, value]) => value),
  };
}

function publicError(res, error, fallback) {
  console.error(fallback, error);
  return res.status(500).json({ success: false, message: fallback });
}

async function getActorProcessIds(connection, actor) {
  if (actor?.role === 'admin') return null;
  const [rows] = await connection.query(
    'SELECT process_id FROM manager_processes WHERE manager_id=?',
    [actor?.id],
  );
  return rows.map((row) => Number(row.process_id));
}

async function canManageTarget(connection, actor, target) {
  if (!manageableRoles(actor?.role).includes(target.role)) return false;
  if (actor.role === 'admin') return true;
  const actorProcessIds = await getActorProcessIds(connection, actor);
  if (!actorProcessIds?.length) return false;
  const table = target.role === 'worker' ? 'worker_processes' : 'manager_processes';
  const idField = target.role === 'worker' ? 'worker_id' : 'manager_id';
  const targetId = target.role === 'worker' ? target.worker_id : target.id;
  if (!targetId) return false;
  const [rows] = await connection.query(
    `SELECT 1 FROM ${table} WHERE ${idField}=? AND process_id IN (${actorProcessIds.map(() => '?').join(',')}) LIMIT 1`,
    [targetId, ...actorProcessIds],
  );
  return rows.length > 0;
}

async function validateProcessAssignment(connection, actor, processIds, required = true) {
  if (required && processIds.length === 0) {
    const error = new Error('Phải phân ít nhất một công đoạn');
    error.status = 400;
    throw error;
  }
  if (!processIds.length) return;
  const [valid] = await connection.query(
    `SELECT id FROM processes WHERE id IN (${processIds.map(() => '?').join(',')}) AND status='active'`,
    processIds,
  );
  if (valid.length !== processIds.length) {
    const error = new Error('Có công đoạn không tồn tại hoặc đã ngừng sử dụng');
    error.status = 400;
    throw error;
  }
  const actorProcessIds = await getActorProcessIds(connection, actor);
  if (actorProcessIds && processIds.some((id) => !actorProcessIds.includes(id))) {
    const error = new Error('Bạn không được phân công đoạn ngoài phạm vi phụ trách');
    error.status = 403;
    throw error;
  }
}

async function replaceProcessAssignments(connection, role, userId, workerId, processIds) {
  if (role === 'worker') {
    await connection.query('DELETE FROM worker_processes WHERE worker_id=?', [workerId]);
    if (processIds.length) {
      await connection.query('INSERT INTO worker_processes (worker_id,process_id) VALUES ' + processIds.map(() => '(?,?)').join(','),
        processIds.flatMap((processId) => [workerId, processId]));
    }
    return;
  }
  await connection.query('DELETE FROM manager_processes WHERE manager_id=?', [userId]);
  if (processIds.length) {
    await connection.query('INSERT INTO manager_processes (manager_id,process_id) VALUES ' + processIds.map(() => '(?,?)').join(','),
      processIds.flatMap((processId) => [userId, processId]));
  }
}

exports.updateUser = async (req, res) => {
  const connection = await db.promise().getConnection();
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'ID người dùng không hợp lệ' });
    const [found] = await connection.query(
      'SELECT u.id,u.role,w.id AS worker_id FROM users u LEFT JOIN workers w ON w.user_id=u.id WHERE u.id=? LIMIT 1',
      [id],
    );
    if (!found.length) return res.status(404).json({ success: false, message: 'Người dùng không tồn tại' });
    if (!await canManageTarget(connection, req.user, found[0])) return res.status(403).json({ success: false, message: 'Bạn không có quyền sửa người dùng này' });

    const payload = {};
    if ('username' in (req.body || {})) payload.username = String(req.body.username || '').trim();
    if ('full_name' in (req.body || {})) payload.full_name = String(req.body.full_name || '').trim();
    if ('status' in (req.body || {})) payload.status = normalizeStatus(req.body.status);
    if (req.body?.password) {
      if (String(req.body.password).length < 6) return res.status(400).json({ success: false, message: 'Mật khẩu tối thiểu 6 ký tự' });
      payload.password = await bcrypt.hash(String(req.body.password), 10);
    }
    if ('username' in payload && !payload.username) return res.status(400).json({ success: false, message: 'Tên đăng nhập không được để trống' });
    if ('full_name' in payload && !payload.full_name) return res.status(400).json({ success: false, message: 'Họ tên không được để trống' });

    const workerPayload = {};
    if (found[0].role === 'worker') {
      for (const field of ['worker_code','phone','department','position','training_percent']) {
        if (Object.prototype.hasOwnProperty.call(req.body || {}, field)) {
          workerPayload[field] = req.body[field] === '' ? null : req.body[field];
        }
      }
      if ('training_percent' in workerPayload) {
        const value = Number(workerPayload.training_percent);
        if (!Number.isFinite(value) || value < 0 || value > 100) return res.status(400).json({ success:false, message:'% học việc phải từ 0 đến 100' });
        workerPayload.training_percent = value;
      }
    }
    const processIdsProvided = Array.isArray(req.body?.process_ids);
    const processIds = processIdsProvided ? normalizeProcessIds(req.body.process_ids) : [];
    if (!Object.keys(payload).length && !Object.keys(workerPayload).length && !processIdsProvided) return res.status(400).json({ success: false, message: 'Không có dữ liệu cập nhật' });

    await connection.beginTransaction();
    if (processIdsProvided) await validateProcessAssignment(connection, req.user, processIds, true);
    if (Object.keys(payload).length) {
      const update = buildUpdateSet(payload);
      await connection.query(`UPDATE users SET ${update.sql} WHERE id=?`, [...update.values, id]);
    }
    if (found[0].role === 'worker' && 'status' in payload) workerPayload.status = payload.status;
    if (found[0].role === 'worker' && Object.keys(workerPayload).length) {
      const update = buildUpdateSet(workerPayload);
      await connection.query(`UPDATE workers SET ${update.sql} WHERE user_id=?`, [...update.values, id]);
    }
    if (processIdsProvided) await replaceProcessAssignments(connection, found[0].role, id, found[0].worker_id, processIds);
    if (Object.prototype.hasOwnProperty.call(payload, 'password') || payload.status === 'inactive') {
      await revokeAllUserFamilies(id, { executor: connection });
    }
    await connection.commit();
    clearWorkerProfile(id);
    deleteCachedAuthUser(id);
    return res.json({ success: true, message: 'Cập nhật người dùng thành công' });
  } catch (error) {
    try { await connection.rollback(); } catch (_) {}
    if (error?.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'Tên đăng nhập hoặc mã công nhân đã tồn tại' });
    if (error?.status) return res.status(error.status).json({ success:false, message:error.message });
    return publicError(res, error, 'Không thể cập nhật người dùng');
  } finally { connection.release(); }
};

function normalizeHeader(value) {
  const normalized = String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/đ/g, 'd').replace(/[^a-z0-9%]+/g, '_').replace(/^_|_$/g, '');
  // The exported "% học việc" header normalizes to "%_hoc_viec".
  // Strip the leading percent marker so import uses the canonical "hoc_viec" key.
  return normalized.replace(/^%_?/, '');
}
function cellText(value) {
  if (value == null) return '';
  if (typeof value === 'object' && value.text != null) return String(value.text).trim();
  return String(value).trim();
}
function parsePercent(value) {
  const raw = String(value ?? '').replace('%', '').replace(',', '.').trim();
  if (!raw) return 100;
  const number = Number(raw);
  if (!Number.isFinite(number) || number < 0 || number > 100) throw new Error('% học việc phải từ 0 đến 100');
  return number;
}

async function loadUsersForTransfer(connection, actor) {
  const roles = manageableRoles(actor?.role);
  if (!roles.length) return [];
  const actorRole = String(actor?.role || '').toLowerCase();
  const actorId = Number(actor?.id);

  // TiDB does not support subqueries in JOIN ... ON conditions.
  // Load users first, then resolve assignments in separate queries.
  const rolePlaceholders = roles.map(() => '?').join(',');
  const [users] = await connection.query(
    `SELECT u.id,u.username,u.full_name,u.role,u.status,u.created_at,
            w.id worker_id,w.worker_code,w.phone,w.department,w.position,w.training_percent
     FROM users u
     LEFT JOIN workers w ON w.user_id=u.id
     WHERE u.role IN (${rolePlaceholders})
     ORDER BY FIELD(u.role,'manager','lead','worker'),u.full_name,u.username`,
    roles,
  );
  if (!users.length) return [];

  const userIds = users.map((row) => Number(row.id));
  const workerIds = users.map((row) => Number(row.worker_id)).filter(Boolean);
  const [workerAssignments] = workerIds.length
    ? await connection.query(
      `SELECT wp.worker_id AS target_id,wp.process_id,p.process_name
       FROM worker_processes wp JOIN processes p ON p.id=wp.process_id
       WHERE wp.worker_id IN (${workerIds.map(() => '?').join(',')})`,
      workerIds,
    )
    : [[]];
  const [managerAssignments] = await connection.query(
    `SELECT mp.manager_id AS target_id,mp.process_id,p.process_name
     FROM manager_processes mp JOIN processes p ON p.id=mp.process_id
     WHERE mp.manager_id IN (${userIds.map(() => '?').join(',')})`,
    userIds,
  );

  let actorProcessIds = null;
  if (actorRole !== 'admin') {
    const [actorAssignments] = await connection.query(
      'SELECT process_id FROM manager_processes WHERE manager_id=?',
      [actorId],
    );
    actorProcessIds = new Set(actorAssignments.map((row) => Number(row.process_id)));
  }

  const workerById = new Map();
  for (const assignment of workerAssignments) {
    const processId = Number(assignment.process_id);
    if (actorProcessIds && !actorProcessIds.has(processId)) continue;
    if (!workerById.has(Number(assignment.target_id))) workerById.set(Number(assignment.target_id), []);
    workerById.get(Number(assignment.target_id)).push({ processId, name: assignment.process_name });
  }
  const managerById = new Map();
  for (const assignment of managerAssignments) {
    const processId = Number(assignment.process_id);
    if (actorProcessIds && !actorProcessIds.has(processId)) continue;
    if (!managerById.has(Number(assignment.target_id))) managerById.set(Number(assignment.target_id), []);
    managerById.get(Number(assignment.target_id)).push({ processId, name: assignment.process_name });
  }

  return users.filter((user) => {
    if (!actorProcessIds) return true;
    const assignments = user.role === 'worker'
      ? workerById.get(Number(user.worker_id)) || []
      : managerById.get(Number(user.id)) || [];
    return assignments.length > 0;
  }).map((user) => {
    const assignments = user.role === 'worker'
      ? workerById.get(Number(user.worker_id)) || []
      : managerById.get(Number(user.id)) || [];
    assignments.sort((a, b) => a.processId - b.processId);
    return { ...user, process_names: [...new Set(assignments.map((item) => item.name))].join(', ') };
  });
}

exports.exportUsersExcel = async (req, res) => {
  const connection = await db.promise().getConnection();
  try {
    const rows = await loadUsersForTransfer(connection, req.user);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('NhanSu');
    sheet.columns = [
      { header: 'ID', key: 'id', width: 10 },
      { header: 'Tên đăng nhập', key: 'username', width: 22 },
      { header: 'Họ và tên', key: 'full_name', width: 28 },
      { header: 'Vai trò', key: 'role', width: 16 },
      { header: 'Mã công nhân', key: 'worker_code', width: 18 },
      { header: 'Số điện thoại', key: 'phone', width: 18 },
      { header: 'Bộ phận', key: 'department', width: 20 },
      { header: 'Vị trí', key: 'position', width: 20 },
      { header: '% học việc', key: 'training_percent', width: 14 },
      { header: 'Công đoạn', key: 'process_names', width: 34 },
      { header: 'Trạng thái', key: 'status', width: 18 },
      { header: 'Mật khẩu', key: 'password', width: 18 },
    ];
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1769D2' } };
    rows.forEach((row) => sheet.addRow({ ...row, password: '' }));
    sheet.autoFilter = { from: 'A1', to: 'L1' };
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="KTC_NhanSu_${new Date().toISOString().slice(0,10)}.xlsx"`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    return publicError(res, error, 'Không thể xuất Excel nhân sự');
  } finally { connection.release(); }
};

// The browser distribution uses JS streams rather than Node stream adapters.
// This path is also exercised by the actual XLSX fixture in a Worker runtime.
async function readImportSheet(encoded) {
  if (encoded.length > 8 * 1024 * 1024) throw Object.assign(new Error('File Excel quá lớn'), { status: 413 });
  const Reader = globalThis.__KTC_CLOUDFLARE_WORKER || process.env.KTC_CLOUDFLARE_WORKER === 'true'
    ? require('exceljs/dist/exceljs.min.js') : ExcelJS;
  const workbook = new Reader.Workbook();
  await workbook.xlsx.load(Buffer.from(encoded, 'base64'));
  return workbook.worksheets[0];
}

const comparable = (value) => value == null ? '' : String(value);
const identityKey = (value) => comparable(value).trim().toLowerCase();
const sameIds = (a, b) => a.length === b.length && a.every((id) => b.includes(id));
const MAX_IMPORT_CHANGES = 100;
const MAX_IMPORT_ROWS = 10000;
function addIndex(index, key, user) {
  if (!key) return;
  if (!index.has(key)) index.set(key, []);
  index.get(key).push(user);
}
function diffFields(current, desired) {
  return Object.fromEntries(Object.entries(desired).filter(([key, value]) => {
    if (key === 'training_percent') return Number(current[key]) !== Number(value);
    return comparable(current[key]) !== comparable(value);
  }));
}
function parseImportRows(sheet, processRows, actor) {
  if (sheet.rowCount > MAX_IMPORT_ROWS + 1) throw Object.assign(new Error('File Excel vượt quá số dòng cho phép'), { status: 413 });
  const headerMap = new Map();
  sheet.getRow(1).eachCell((cell, column) => headerMap.set(normalizeHeader(cell.value), column));
  for (const key of ['ten_dang_nhap', 'ho_va_ten', 'vai_tro', 'cong_doan']) {
    if (!headerMap.has(key)) throw Object.assign(new Error('Thiếu cột bắt buộc: ' + key.replaceAll('_',' ')), { status: 400 });
  }
  const processByKey = new Map();
  for (const p of processRows) for (const key of [p.id, p.process_code, p.process_name]) {
    if (key != null) processByKey.set(identityKey(key), Number(p.id));
  }
  const rows = []; const errors = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber++) {
    const row = sheet.getRow(rowNumber);
    const get = (key, fallback = '') => headerMap.has(key) ? cellText(row.getCell(headerMap.get(key)).value) : fallback;
    const username = get('ten_dang_nhap'), full_name = get('ho_va_ten');
    if (!username && !full_name) continue;
    try {
      const rawRole = get('vai_tro').toLowerCase();
      const role = rawRole.includes('công nhân') ? 'worker' : rawRole.includes('tổ trưởng') ? 'lead' : rawRole.includes('quản lý') ? 'manager' : rawRole;
      if (!username || !full_name || !manageableRoles(actor.role).includes(role)) throw new Error('Tên, họ tên hoặc vai trò không hợp lệ');
      const tokens = get('cong_doan').split(/[,;|]/).map(identityKey).filter(Boolean);
      if (!tokens.length || tokens.some(k => !processByKey.has(k))) throw new Error('Công đoạn không tồn tại hoặc không hoạt động');
      const processIds = normalizeProcessIds(tokens.map(k => processByKey.get(k)));
      const rawStatus = get('trang_thai', 'active').toLowerCase();
      const status = rawStatus.includes('ngừng') || rawStatus.includes('inactive') ? 'inactive' : 'active';
      const password = get('mat_khau');
      if (password && password.length < 6) throw new Error('Mật khẩu tối thiểu 6 ký tự');
      const id = get('id');
      if (id && !/^\d+$/.test(id)) throw new Error('ID không hợp lệ');
      const workerCode = get('ma_cong_nhan');
      if (role === 'worker' && !workerCode) throw new Error('Công nhân bắt buộc có mã công nhân');
      const user = { username, full_name, status };
      const worker = role === 'worker' ? { worker_code: workerCode, phone: get('so_dien_thoai') || null, department: get('bo_phan') || 'Sản xuất', position: get('vi_tri') || 'Công nhân', training_percent: parsePercent(get('hoc_viec', '100')), status } : null;
      rows.push({ rowNumber, id, role, user, worker, password, processIds });
    } catch (error) { errors.push('Dòng ' + rowNumber + ': ' + error.message); }
  }
  return { rows, errors };
}

function planImport(rows, existing, workerAssignments, managerAssignments, actor, actorProcesses) {
  const byId = new Map(existing.map(u => [String(u.id), u]));
  const byUsername = new Map(), byCode = new Map();
  // Preserve historical case-distinct identities on ID-matched unchanged rows.
  for (const u of existing) {
    addIndex(byUsername, identityKey(u.username), u);
    addIndex(byCode, identityKey(u.worker_code), u);
  }
  const assignmentMap = (list, key) => {
    const result = new Map();
    for (const item of list) {
      const id = String(item[key]);
      if (!result.has(id)) result.set(id, []);
      result.get(id).push(Number(item.process_id));
    }
    return result;
  };
  const workerById = assignmentMap(workerAssignments, 'worker_id');
  const managerById = assignmentMap(managerAssignments, 'manager_id');
  const allowed = actor.role === 'admin' ? null : new Set(actorProcesses.map(Number));
  const changes = [], errors = [], seen = new Map(), plannedNames = new Map(), plannedCodes = new Map();
  let unchanged = 0, duplicates = 0;
  for (const row of rows) {
    try {
      if (allowed && row.processIds.some(id => !allowed.has(id))) throw new Error('Công đoạn nằm ngoài phạm vi quản lý');
      const nameKey = identityKey(row.user.username), codeKey = identityKey(row.worker?.worker_code);
      const nameMatches = byUsername.get(nameKey) || [], codeMatches = byCode.get(codeKey) || [];
      let target = row.id ? byId.get(row.id) : null;
      if (row.id && !target) throw new Error('ID không tồn tại: hãy xuất lại danh sách mới nhất');
      if (!row.id) {
        const exact = [...new Map([...nameMatches.filter(u => comparable(u.username) === row.user.username), ...codeMatches.filter(u => comparable(u.worker_code) === row.worker?.worker_code)].map(u => [String(u.id),u])).values()];
        const allMatches = [...new Set([...nameMatches, ...codeMatches])];
        if (exact.length > 1 || (allMatches.length && exact.length !== 1)) throw new Error('Tên đăng nhập hoặc mã công nhân không xác định duy nhất');
        target = exact[0] || null;
      }
      if (target && !row.id && (comparable(target.username) !== row.user.username || (row.worker && comparable(target.worker_code) !== row.worker.worker_code))) throw new Error('Danh tính không khớp: hãy dùng ID từ file xuất');
      if (target && row.id && row.worker && comparable(target.username) !== row.user.username && comparable(target.worker_code) !== row.worker.worker_code) throw new Error('Không được thay đổi đồng thời tên đăng nhập và mã công nhân qua Excel');
      if (target && target.role !== row.role) throw new Error('Không được thay đổi vai trò qua Excel');
      if (target && row.role === 'worker' && !target.worker_id) throw new Error('Tài khoản thiếu hồ sơ công nhân');
      const targetId = target ? String(target.id) : null;
      const targetKey = targetId ? 'id:' + targetId : 'new:' + nameKey;
      const signature = JSON.stringify([row.role,row.user,row.worker,row.password,[...row.processIds].sort((a,b)=>a-b)]);
      if (seen.has(targetKey)) {
        if (seen.get(targetKey) !== signature) throw new Error('Có nhiều dòng khác nhau cho cùng một tài khoản');
        duplicates++; continue;
      }
      seen.set(targetKey, signature);
      // Reject creating/changing ambiguous identities; unchanged legacy identities are not rewritten.
      const nameChanged = !target || comparable(target.username) !== row.user.username;
      const codeChanged = row.worker && (!target || comparable(target.worker_code) !== row.worker.worker_code);
      if (nameChanged && (nameMatches.some(u => String(u.id) !== targetId) || plannedNames.has(nameKey))) throw new Error('Tên đăng nhập đã tồn tại');
      if (codeChanged && (codeMatches.some(u => String(u.id) !== targetId) || plannedCodes.has(codeKey))) throw new Error('Mã công nhân đã tồn tại');
      if (nameChanged) plannedNames.set(nameKey, targetKey);
      if (codeChanged) plannedCodes.set(codeKey, targetKey);
      if (!target) {
        if (row.role !== 'worker' && !row.password) throw new Error('Tài khoản quản lý mới bắt buộc có mật khẩu');
        changes.push({ ...row, target: null }); continue;
      }
      const currentIds = normalizeProcessIds(row.role === 'worker' ? workerById.get(String(target.worker_id)) : managerById.get(targetId));
      if (allowed && !currentIds.some(id => allowed.has(id))) throw new Error('Không có quyền cập nhật tài khoản này');
      // Managers see only their own process names in exported Excel; preserve all other assignments.
      const processIds = normalizeProcessIds([...row.processIds, ...(allowed ? currentIds.filter(id => !allowed.has(id)) : [])]);
      const userPatch = diffFields(target, row.user);
      const workerPatch = row.worker ? diffFields({ ...target, status: target.worker_status }, row.worker) : {};
      const assignmentsChanged = !sameIds(currentIds, processIds);
      if (!Object.keys(userPatch).length && !Object.keys(workerPatch).length && !assignmentsChanged && !row.password) { unchanged++; continue; }
      // Shared workers must not be globally renamed, locked or have credentials reset by a partial-scope manager.
      if (allowed && currentIds.some(id => !allowed.has(id)) && (Object.keys(userPatch).length || Object.keys(workerPatch).length || row.password)) {
        throw new Error('Thông tin dùng chung ngoài phạm vi quản lý; cần Admin cập nhật');
      }
      changes.push({ ...row, processIds, target, userPatch, workerPatch, assignmentsChanged });
    } catch (error) { errors.push('Dòng ' + row.rowNumber + ': ' + error.message); }
  }
  return { changes, errors, unchanged, duplicates };
}

// With the existing 100-change cap, each bulk statement is bounded. Never
// infer AUTO_INCREMENT IDs (TiDB does not guarantee consecutive allocation).
const MAX_IMPORT_DB_QUERIES = 20;
const placeholders = (n) => Array(n).fill('?').join(',');
async function bulkInsert(connection, table, columns, rows) {
  if (!rows.length) return;
  const tuple = '(' + placeholders(columns.length) + ')';
  await connection.query('INSERT INTO ' + table + ' (' + columns.join(',') + ') VALUES ' + rows.map(() => tuple).join(','), rows.flat());
}
async function bulkPatch(connection, table, key, fields, changes) {
  const relevant = changes.filter(item => Object.keys(item.patch).length);
  if (!relevant.length) return;
  const clauses = [], params = [];
  for (const field of fields) {
    const items = relevant.filter(item => Object.hasOwn(item.patch, field));
    if (!items.length) continue;
    clauses.push(field + ' = CASE ' + key + ' ' + items.map(() => 'WHEN ? THEN ?').join(' ') + ' ELSE ' + field + ' END');
    for (const item of items) params.push(item.id, item.patch[field]);
  }
  if (!clauses.length) return;
  await connection.query('UPDATE ' + table + ' SET ' + clauses.join(',') + ' WHERE ' + key + ' IN (' + placeholders(relevant.length) + ')', [...params, ...relevant.map(item => item.id)]);
}
async function bulkAssignments(connection, table, key, changes) {
  const replacements = changes.filter(item => item.replace);
  if (replacements.length) await connection.query('DELETE FROM ' + table + ' WHERE ' + key + ' IN (' + placeholders(replacements.length) + ')', replacements.map(item => item.id));
  await bulkInsert(connection, table, [key,'process_id'], changes.flatMap(item => item.processIds.map(id => [item.id,id])));
}
function uniqueLookup(rows, field, expected) {
  const result = new Map();
  for (const row of rows) {
    const key = String(row[field]);
    if (!expected.has(key)) continue;
    if (result.has(key) || row.id == null) throw new Error('Import identity lookup is ambiguous');
    result.set(key,row);
  }
  if (result.size !== expected.size) throw new Error('Import identity lookup is incomplete');
  return result;
}
async function writeImportPlan(connection, changes) {
  const fresh = changes.filter(item => !item.target);
  const existing = changes.filter(item => item.target);
  const userPatches = [], workerPatches = [], revokeIds = [];
  // Finish all expensive credential work before the first SQL write.
  const newUsers = [];
  for (const item of fresh) {
    const hash = await bcrypt.hash(item.password || crypto.randomBytes(32).toString('hex'),10);
    newUsers.push([item.user.username,hash,item.user.full_name,item.role,item.user.status]);
  }
  for (const item of existing) {
    const patch = {...item.userPatch};
    if (item.password) patch.password = await bcrypt.hash(item.password,10);
    userPatches.push({id:item.target.id,patch});
    if (item.worker) workerPatches.push({id:item.target.worker_id,patch:item.workerPatch});
    if (item.password || patch.status === 'inactive') revokeIds.push(item.target.id);
  }
  await bulkInsert(connection,'users',['username','password','full_name','role','status'],newUsers);
  let usersByName = new Map(), workersByUser = new Map();
  if (fresh.length) {
    const names = fresh.map(item => item.user.username);
    const [users] = await connection.query('SELECT id,username,role FROM users WHERE username IN (' + placeholders(names.length) + ')',names);
    usersByName = uniqueLookup(users,'username',new Set(names));
    for (const item of fresh) {
      if (usersByName.get(item.user.username).role !== item.role) throw new Error('Import user role mismatch');
    }
    const workers = fresh.filter(item => item.worker);
    const workerRows = workers.map(item => {
      const w = item.worker;
      return [usersByName.get(item.user.username).id,w.worker_code,w.phone,w.department,w.position,w.training_percent,w.status];
    });
    if (workerRows.length) {
      await bulkInsert(connection,'workers',['user_id','worker_code','phone','department','position','training_percent','status'],workerRows);
      const ids = workerRows.map(row => row[0]);
      const [found] = await connection.query('SELECT id,user_id,worker_code FROM workers WHERE user_id IN (' + placeholders(ids.length) + ')',ids);
      workersByUser = uniqueLookup(found,'user_id',new Set(ids.map(String)));
      for (const row of workerRows) if (String(workersByUser.get(String(row[0])).worker_code) !== row[1]) throw new Error('Import worker code mismatch');
    }
  }
  await bulkPatch(connection,'users','id',['username','full_name','status','password'],userPatches);
  await bulkPatch(connection,'workers','id',['worker_code','phone','department','position','training_percent','status'],workerPatches);
  const workerLinks=[], managerLinks=[];
  for (const item of changes) {
    if (item.target && !item.assignmentsChanged) continue;
    const userId = item.target?.id ?? usersByName.get(item.user.username).id;
    const id = item.worker ? (item.target?.worker_id ?? workersByUser.get(String(userId)).id) : userId;
    (item.worker ? workerLinks : managerLinks).push({id,replace:!!item.target,processIds:item.processIds});
  }
  await bulkAssignments(connection,'worker_processes','worker_id',workerLinks);
  await bulkAssignments(connection,'manager_processes','manager_id',managerLinks);
  if (revokeIds.length) await connection.query('UPDATE user_sessions SET revoked_at=COALESCE(revoked_at,NOW()) WHERE user_id IN (' + placeholders(revokeIds.length) + ') AND revoked_at IS NULL',revokeIds);
  return {created:fresh.length,updated:existing.length,invalidate:existing.map(item=>item.target.id)};
}

exports.importUsersExcel = async (req, res) => {
  let connection, commitAttempted = false;
  const invalidRows = (errors) => res.status(400).json({ success:false, code:'USER_IMPORT_VALIDATION_FAILED', message:'File Excel có dữ liệu không hợp lệ: ' + errors.slice(0, 3).join('; '), errors:errors.slice(0, 20), error_count:errors.length });
  try {
    const raw = String(req.body?.file_base64 || '');
    const encoded = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
    if (!encoded) return res.status(400).json({ success:false, message:'Chưa chọn file Excel' });
    if (!['admin', 'manager'].includes(req.user?.role)) return res.status(403).json({ success:false, message:'Không có quyền nhập Excel' });
    let sheet;
    try { sheet = await readImportSheet(encoded); } catch (error) {
      if (error.status === 413) throw error;
      return res.status(400).json({ success:false, code:'USER_IMPORT_INVALID_XLSX', message:'Không đọc được file XLSX' });
    }
    if (!sheet) return res.status(400).json({ success:false, message:'File Excel không có sheet dữ liệu' });
    connection = await db.promise().getConnection();
    let queries = 0;
    const importExecutor = {query(sql,params) {
      if (++queries > MAX_IMPORT_DB_QUERIES) throw Object.assign(new Error('Import SQL budget exceeded'),{isImportBudget:true});
      return connection.query(sql,params);
    }};
    await connection.beginTransaction();
    const [processRows] = await importExecutor.query("SELECT id,process_code,process_name FROM processes WHERE status='active'");
    const parsed = parseImportRows(sheet, processRows, req.user);
    if (parsed.errors.length) { await connection.rollback(); return invalidRows(parsed.errors); }
    const [existing] = await importExecutor.query('SELECT u.id,u.username,u.full_name,u.role,u.status,w.id worker_id,w.worker_code,w.phone,w.department,w.position,w.training_percent,w.status worker_status FROM users u LEFT JOIN workers w ON w.user_id=u.id');
    const [workerAssignments] = await importExecutor.query('SELECT worker_id,process_id FROM worker_processes');
    const [managerAssignments] = await importExecutor.query('SELECT manager_id,process_id FROM manager_processes');
    const actorProcesses = managerAssignments.filter(a => String(a.manager_id) === String(req.user.id)).map(a => Number(a.process_id));
    const plan = planImport(parsed.rows, existing, workerAssignments, managerAssignments, req.user, actorProcesses);
    if (plan.errors.length) { await connection.rollback(); return invalidRows(plan.errors); }
    // Bound actual changes, not input size. Large round-trip exports are cheap when unchanged.
    if (plan.changes.length > MAX_IMPORT_CHANGES) {
      await connection.rollback();
      return res.status(422).json({ success:false, code:'USER_IMPORT_CHANGE_LIMIT', message:'Có ' + plan.changes.length + ' dòng thay đổi. Mỗi lần chỉ nhập tối đa ' + MAX_IMPORT_CHANGES + ' thay đổi để bảo đảm an toàn; hãy chia file.', changed:plan.changes.length });
    }
    const {created,updated,invalidate} = await writeImportPlan(importExecutor,plan.changes);
    commitAttempted = true;
    await connection.commit();
    for (const id of invalidate) { clearWorkerProfile(id); deleteCachedAuthUser(id); }
    return res.json({ success:true, message:'Đã nhập Excel: ' + created + ' thêm mới, ' + updated + ' cập nhật, ' + plan.unchanged + ' không thay đổi, ' + plan.duplicates + ' dòng lặp bỏ qua', created, updated, unchanged:plan.unchanged, duplicates:plan.duplicates });
  } catch (error) {
    let rollbackFailed = false;
    if (connection) try { await connection.rollback(); } catch (_) { rollbackFailed = true; }
    if (rollbackFailed || commitAttempted) {
      console.error('[KTC][IMPORT] transaction outcome unknown; reconcile before retry', {requestId:req.id || req.requestId || null});
      return res.status(503).json({success:false,code:'USER_IMPORT_OUTCOME_UNKNOWN',message:'Chưa xác nhận được trạng thái giao dịch. Vui lòng kiểm tra dữ liệu trước khi thử lại.'});
    }
    if (error.isSubrequestLimit || error.isImportBudget) return res.status(503).json({success:false,code:'USER_IMPORT_RESOURCE_LIMIT',message:'Vượt giới hạn xử lý nhập nhân sự; giao dịch chưa được lưu.'});
    if (error.status === 400 || error.status === 413) return res.status(error.status).json({success:false,message:error.message});
    if (error.code === 'ER_DUP_ENTRY' || Number(error.errno) === 1062) return res.status(409).json({success:false,code:'USER_IMPORT_CONFLICT',message:'Tên đăng nhập hoặc mã công nhân đã tồn tại; không nhập dữ liệu'});
    return publicError(res,error,'Không thể nhập Excel nhân sự');
  } finally { if (connection) await connection.release(); }
};

// Internal pure helpers for regression tests; no route exposure.
exports._importTest = { readImportSheet, parseImportRows, planImport, writeImportPlan, MAX_IMPORT_CHANGES, MAX_IMPORT_DB_QUERIES };

