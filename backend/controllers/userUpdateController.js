const { replaceProcessAssignments } = require('../services/userProcessAssignmentService');
const bcrypt = require('bcrypt');
const db = require('../config/db');
const { clearWorkerProfile } = require('../utils/workerProfileCache');
const { deleteCachedAuthUser } = require('../utils/authUserCache');
const { revokeAllUserFamilies } = require('../services/refreshSessionService');
const { assertUserManagementScope } = require('../services/processAuthorizationService');
const AuditService = require('../services/auditService');

const normalizeStatus = (value) => {
  if (!['active', 'inactive'].includes(value)) throw Object.assign(new Error('Trạng thái tài khoản không hợp lệ'), {status:400});
  return value;
};
const normalizeProcessIds = (value) => [...new Set((Array.isArray(value) ? value : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
const buildUpdateSet = (payload) => { const entries = Object.entries(payload || {}); if (!entries.length) return null; return { sql: entries.map(([field]) => `\`${field.replace(/`/g,'``')}\`=?`).join(','), values: entries.map(([,value]) => value) }; };

async function getActorProcessIds(connection, actor) {
  if (actor?.role === 'admin') return null;
  const [rows] = await connection.query('SELECT process_id FROM manager_processes WHERE manager_id=?',[actor?.id]);
  return rows.map(r => Number(r.process_id));
}
async function canManageTarget(connection, actor, target) {
  try {
    await assertUserManagementScope(actor, target, { executor: connection, action:'USER_MANAGEMENT_UPDATE', requireAllAssignments: actor?.role === 'lead' });
    return true;
  } catch (_) {
    return false;
  }

}
async function validateProcessAssignment(connection, actor, processIds) {
  if (!processIds.length) throw Object.assign(new Error('Phải phân ít nhất một công đoạn'),{status:400});
  const [valid] = await connection.query(`SELECT id FROM processes WHERE id IN (${processIds.map(()=>'?').join(',')}) AND status='active'`,processIds);
  if (new Set(valid.map(r=>Number(r.id))).size !== processIds.length) throw Object.assign(new Error('Có công đoạn không tồn tại hoặc đã ngừng sử dụng'),{status:400});
  const actorProcessIds = await getActorProcessIds(connection,actor);
  if (actorProcessIds && processIds.some(id=>!actorProcessIds.includes(id))) throw Object.assign(new Error('Bạn không được phân công đoạn ngoài phạm vi phụ trách'),{status:403});
}

exports.updateUser = async (req,res) => {
  const connection = await db.promise().getConnection();
  let updateTransaction = false;
  try {
    const id=Number(req.params.id);
    if(!Number.isInteger(id)||id<=0)return res.status(400).json({success:false,message:'ID người dùng không hợp lệ'});
    const [found]=await connection.query('SELECT u.id,u.role,u.status,w.id AS worker_id FROM users u LEFT JOIN workers w ON w.user_id=u.id WHERE u.id=? LIMIT 1',[id]);
    if(!found.length)return res.status(404).json({success:false,message:'Người dùng không tồn tại'});
    if(!await canManageTarget(connection,req.user,found[0]))return res.status(403).json({success:false,message:'Bạn không có quyền sửa người dùng này'});
    const body=req.body||{};
    const payload={};
    if('username'in body)payload.username=String(body.username||'').trim();
    if('full_name'in body)payload.full_name=String(body.full_name||'').trim();
    if('status'in body)payload.status=normalizeStatus(body.status);
    if(body.password){if(String(body.password).length<6)return res.status(400).json({success:false,message:'Mật khẩu tối thiểu 6 ký tự'});payload.password=await bcrypt.hash(String(body.password),10);}
    if('username'in payload&&!payload.username)return res.status(400).json({success:false,message:'Tên đăng nhập không được để trống'});
    if('full_name'in payload&&!payload.full_name)return res.status(400).json({success:false,message:'Họ tên không được để trống'});
    const workerPayload={};
    if(found[0].role==='worker'){
      for(const field of ['worker_code','phone','department','position','training_percent'])if(Object.prototype.hasOwnProperty.call(body,field))workerPayload[field]=body[field]===''?null:body[field];
      if('training_percent'in workerPayload){const value=Number(workerPayload.training_percent);if(!Number.isFinite(value)||value<0||value>100)return res.status(400).json({success:false,message:'% học việc phải từ 0 đến 100'});workerPayload.training_percent=value;}
    }
    const processIdsProvided=Array.isArray(body.process_ids);
    const processIds=processIdsProvided?normalizeProcessIds(body.process_ids):[];
    if(!Object.keys(payload).length&&!Object.keys(workerPayload).length&&!processIdsProvided)return res.status(400).json({success:false,message:'Không có dữ liệu cập nhật'});
    if(processIdsProvided && req.user?.role === 'admin_ops') {
      return res.status(403).json({success:false,code:'ROLE_SCOPE_FORBIDDEN',message:'Admin vận hành không được thay đổi phân công công đoạn của tài khoản hiện có'});
    }
    await connection.beginTransaction(); updateTransaction = true;
    const [locked] = await connection.query('SELECT u.id,u.role,u.status,w.id AS worker_id FROM users u LEFT JOIN workers w ON w.user_id=u.id WHERE u.id=? FOR UPDATE',[id]);
    if (!locked.length) throw Object.assign(new Error('Người dùng không tồn tại'),{status:404});
    if (locked[0].role !== found[0].role || String(locked[0].worker_id) !== String(found[0].worker_id)) throw Object.assign(new Error('Người dùng đã thay đổi; vui lòng tải lại'),{status:409});
    found[0] = locked[0];
    if (!await canManageTarget(connection,req.user,found[0])) throw Object.assign(new Error('Bạn không có quyền sửa người dùng này'),{status:403});
    if(processIdsProvided)await validateProcessAssignment(connection,req.user,processIds);
    let effectiveProcessIds = processIds;
    if(req.user?.role !== 'admin') {
      const actorIds = new Set(await getActorProcessIds(connection, req.user));
      const isWorker = found[0].role === 'worker';
      const targetId = isWorker ? found[0].worker_id : id;
      const table = isWorker ? 'worker_processes' : 'manager_processes';
      const field = isWorker ? 'worker_id' : 'manager_id';
      const [assignments] = await connection.query(`SELECT process_id FROM ${table} WHERE ${field}=?`, [targetId]);
      const outside = normalizeProcessIds(assignments.map(row => row.process_id)).filter(pid => !actorIds.has(pid));
      if(outside.length && (Object.keys(payload).length || Object.keys(workerPayload).length)) {
        throw Object.assign(new Error('Thông tin dùng chung ngoài phạm vi quản lý; cần Admin cập nhật'), {status:403});
      }
      if(processIdsProvided) effectiveProcessIds = normalizeProcessIds([...processIds, ...outside]);
    }
    if (req._masterControlStatusAudit && payload.status === String(found[0].status || '')) {
      await connection.commit(); updateTransaction = false;
      return res.json({success:true,changed:false,message:'Trạng thái tài khoản không thay đổi'});
    }
    if(Object.keys(payload).length){const update=buildUpdateSet(payload);await connection.query(`UPDATE users SET ${update.sql} WHERE id=?`,[...update.values,id]);}
    if(found[0].role==='worker'&&'status'in payload)workerPayload.status=payload.status;
    if(found[0].role==='worker'&&Object.keys(workerPayload).length){const update=buildUpdateSet(workerPayload);await connection.query(`UPDATE workers SET ${update.sql} WHERE user_id=?`,[...update.values,id]);}
    if(processIdsProvided && found[0].role==='worker' && !found[0].worker_id) throw Object.assign(new Error('Tài khoản công nhân chưa có hồ sơ công nhân'),{status:400});
    if(processIdsProvided)await replaceProcessAssignments(connection,found[0].role,id,found[0].worker_id,effectiveProcessIds);
    if(Object.prototype.hasOwnProperty.call(payload,'password') || (payload.status === 'inactive' && payload.status !== String(found[0].status || ''))) await revokeAllUserFamilies(id,{executor:connection});
    const statusChanged = 'status' in payload && payload.status !== String(found[0].status || '');
    const controlAudit = req._masterControlStatusAudit;
    if (statusChanged && controlAudit) {
      await AuditService.logActivity({
        userId: req.user.id,
        action: payload.status === 'inactive' ? 'CONTROL_USER_LOCKED' : 'CONTROL_USER_UNLOCKED',
        entityType: 'user', entityId: id,
        description: `${payload.status === 'inactive' ? 'Khóa' : 'Mở khóa'} tài khoản #${id} (${found[0].role}) từ Master Control`,
        metadata: { before: { status: found[0].status }, after: { status: payload.status }, target_role: found[0].role, reason: controlAudit.reason, actor_is_super_admin: req.user?.is_super_admin === true, request_id: req.requestId || null, reversible: true },
        req,
      }, connection);
    } else if (statusChanged && !req._statusAuditHandled) {
      await AuditService.logActivity({userId:req.user?.id,action:payload.status==='inactive'?'USER_LOCKED':'USER_UNLOCKED',entityType:'user',entityId:id,description:`${payload.status==='inactive'?'Khóa':'Mở khóa'} tài khoản #${id} (${found[0].role})`,metadata:{before:{status:found[0].status??null},after:{status:payload.status},target_role:found[0].role,reversible:true,actor_role:req.user?.role||null,request_id:req.requestId||null},req},connection);
    }
    if(updateTransaction) { await connection.commit(); updateTransaction = false; }
    clearWorkerProfile(id);
    deleteCachedAuthUser(id);
    return res.json({success:true,...(controlAudit ? { changed: statusChanged } : {}),message:payload.status==='inactive'?'Đã khóa tài khoản (có thể mở lại)':'Cập nhật người dùng thành công'});
  } catch(error){
    if(updateTransaction) { try { await connection.rollback(); } catch (_) {} }
    if(error?.code==='ER_DUP_ENTRY')return res.status(409).json({success:false,message:'Tên đăng nhập hoặc mã công nhân đã tồn tại'});
    if(error?.status)return res.status(error.status).json({success:false,...(error.code ? {code:error.code} : {}),message:error.message});
    console.error('UPDATE USER ERROR:',error);
    return res.status(500).json({success:false,message:`TiDB query failed: ${error?.message||'Không thể cập nhật người dùng'}`});
  } finally { connection.release(); }
};
