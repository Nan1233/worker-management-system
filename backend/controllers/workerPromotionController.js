const bcrypt = require('bcrypt');
const crypto = require('node:crypto');
const db = require('../config/db');
const { clearWorkerProfile } = require('../utils/workerProfileCache');
const { deleteCachedAuthUser } = require('../utils/authUserCache');
const { revokeAllUserFamilies } = require('../services/refreshSessionService');
const { assertUserManagementScope } = require('../services/processAuthorizationService');

function generateInitialPassword() {
  return crypto.randomBytes(18).toString('base64url');
}

async function loadWorkerTarget(connection, targetId) {
  const [targets] = await connection.query(
    `SELECT u.id,u.role,u.status,u.full_name,u.username,w.id AS worker_id,w.worker_code
     FROM users u LEFT JOIN workers w ON w.user_id=u.id WHERE u.id=? LIMIT 1`,
    [targetId]
  );
  return targets[0] || null;
}

async function loadWorkerAssignments(connection, workerId) {
  const [assignments] = await connection.query(
    `SELECT wp.process_id,p.process_name FROM worker_processes wp
     JOIN processes p ON p.id=wp.process_id WHERE wp.worker_id=? ORDER BY wp.process_id`,
    [workerId]
  );
  return assignments;
}

async function assertManagerScope(req, connection, workerId) {
  const target = { id: null, role: 'worker', worker_id: workerId };
  const [users] = await connection.query('SELECT u.id FROM users u JOIN workers w ON w.user_id=u.id WHERE w.id=? LIMIT 1', [workerId]);
  target.id = users[0]?.id || null;
  if (!target.id) return false;
  try { await assertUserManagementScope(req.user, target, { executor: connection, action:'USER_PROMOTION', requireAllAssignments: true }); return true; }
  catch (_) { return false; }
  if (String(req.user?.role || '').toLowerCase() === 'admin') return true;
  const [allowed] = await connection.query(
    `SELECT 1 FROM manager_processes actor_mp
     WHERE actor_mp.manager_id=? AND actor_mp.process_id IN
     (SELECT wp.process_id FROM worker_processes wp WHERE wp.worker_id=?) LIMIT 1`,
    [req.user.id, workerId]
  );
  return allowed.length > 0;
}

exports.promoteWorkerToLead = async (req, res) => {
  const connection = await db.promise().getConnection();
  try {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) return res.status(400).json({ success:false, message:'ID người dùng không hợp lệ' });
    if (!['admin', 'manager'].includes(String(req.user?.role || '').toLowerCase())) return res.status(403).json({ success:false, message:'Chỉ Admin hoặc Quản lý mới có quyền nâng công nhân lên tổ trưởng' });

    const target = await loadWorkerTarget(connection, targetId);
    if (!target) return res.status(404).json({ success:false, message:'Người dùng không tồn tại' });
    if (target.role !== 'worker' || !target.worker_id) return res.status(409).json({ success:false, message:'Chỉ có thể nâng tài khoản công nhân lên tổ trưởng' });
    if (!(await assertManagerScope(req, connection, target.worker_id))) return res.status(403).json({ success:false, message:'Bạn không có quyền nâng công nhân này lên tổ trưởng' });

    const assignments = await loadWorkerAssignments(connection, target.worker_id);
    if (!assignments.length) return res.status(400).json({ success:false, message:'Công nhân chưa được phân công công đoạn nên chưa thể nâng lên tổ trưởng' });

    await connection.beginTransaction();
    const initialPassword = generateInitialPassword();
    const passwordHash = await bcrypt.hash(initialPassword, 10);
    await connection.query('UPDATE users SET role=\'lead\', password=?, status=\'active\' WHERE id=?', [passwordHash, targetId]);
    await connection.query('UPDATE workers SET position=\'Tổ trưởng\' WHERE id=?', [target.worker_id]);
    await connection.query('DELETE FROM worker_processes WHERE worker_id=?', [target.worker_id]);
    for (const assignment of assignments) {
      await connection.query(`INSERT INTO manager_processes (manager_id,process_id) VALUES (?,?) ON DUPLICATE KEY UPDATE manager_id=VALUES(manager_id), process_id=VALUES(process_id)`, [targetId, assignment.process_id]);
    }
    await revokeAllUserFamilies(targetId, { executor: connection });
    await connection.commit();
    clearWorkerProfile(targetId); deleteCachedAuthUser(targetId);
    return res.json({ success:true, message:`Đã nâng ${target.full_name || target.username} lên tổ trưởng`, data:{ user_id:targetId, role:'lead', username:target.username, process_ids:assignments.map(x=>Number(x.process_id)), initial_password:initialPassword } });
  } catch (error) {
    try { await connection.rollback(); } catch (_) {}
    if (error?.code === 'ER_DUP_ENTRY') return res.status(409).json({ success:false, message:'Tài khoản đã được phân công công đoạn này' });
    console.error('promoteWorkerToLead error', error);
    return res.status(500).json({ success:false, message:'Không thể nâng công nhân lên tổ trưởng' });
  } finally { connection.release(); }
};

exports.promoteWorkerToManager = async (req, res) => {
  const connection = await db.promise().getConnection();
  try {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) return res.status(400).json({ success:false, message:'ID người dùng không hợp lệ' });
    if (String(req.user?.role || '').toLowerCase() !== 'admin') return res.status(403).json({ success:false, message:'Chỉ Admin mới có quyền nâng công nhân lên Quản lý' });

    const target = await loadWorkerTarget(connection, targetId);
    if (!target) return res.status(404).json({ success:false, message:'Người dùng không tồn tại' });
    if (target.role !== 'worker' || !target.worker_id) return res.status(409).json({ success:false, message:'Chỉ có thể nâng tài khoản công nhân lên Quản lý' });

    const assignments = await loadWorkerAssignments(connection, target.worker_id);
    if (!assignments.length) return res.status(400).json({ success:false, message:'Công nhân chưa được phân công công đoạn nên chưa thể nâng lên Quản lý' });

    await connection.beginTransaction();
    const initialPassword = generateInitialPassword();
    const passwordHash = await bcrypt.hash(initialPassword, 10);
    await connection.query('UPDATE users SET role=\'manager\', password=?, status=\'active\' WHERE id=?', [passwordHash, targetId]);
    await connection.query('UPDATE workers SET position=\'Quản lý\' WHERE id=?', [target.worker_id]);
    await connection.query('DELETE FROM worker_processes WHERE worker_id=?', [target.worker_id]);
    for (const assignment of assignments) {
      await connection.query(`INSERT INTO manager_processes (manager_id,process_id) VALUES (?,?) ON DUPLICATE KEY UPDATE manager_id=VALUES(manager_id), process_id=VALUES(process_id)`, [targetId, assignment.process_id]);
    }
    await revokeAllUserFamilies(targetId, { executor: connection });
    await connection.commit();
    clearWorkerProfile(targetId); deleteCachedAuthUser(targetId);
    return res.json({ success:true, message:`Đã nâng ${target.full_name || target.username} lên Quản lý`, data:{ user_id:targetId, role:'manager', username:target.username, process_ids:assignments.map(x=>Number(x.process_id)), initial_password:initialPassword } });
  } catch (error) {
    try { await connection.rollback(); } catch (_) {}
    if (error?.code === 'ER_DUP_ENTRY') return res.status(409).json({ success:false, message:'Tài khoản đã được phân công công đoạn này' });
    console.error('promoteWorkerToManager error', error);
    return res.status(500).json({ success:false, message:'Không thể nâng công nhân lên Quản lý' });
  } finally { connection.release(); }
};
