'use strict';

const db = require('../config/db');
const AuditService = require('../services/auditService');
const updateUserController = require('./userUpdateController');

exports.updateAccountStatus = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const status = String(req.body?.status || '').trim().toLowerCase();
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ success: false, code: 'CONTROL_USER_INVALID', message: 'ID người dùng không hợp lệ' });
    if (!['active', 'inactive'].includes(status)) return res.status(400).json({ success: false, code: 'CONTROL_STATUS_INVALID', message: 'Trạng thái phải là active hoặc inactive' });
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 3 || reason.length > 500) return res.status(400).json({ success: false, code: 'CONTROL_REASON_REQUIRED', message: 'Vui lòng nhập lý do (3–500 ký tự)' });
    if (id === Number(req.user.id) && status === 'inactive') return res.status(400).json({ success: false, code: 'CONTROL_SELF_LOCK_FORBIDDEN', message: 'Không thể tự khóa tài khoản đang đăng nhập' });
    const [found] = await db.promise().query('SELECT id, role, status FROM users WHERE id=? LIMIT 1', [id]);
    const before = found?.[0];
    if (!before) return res.status(404).json({ success: false, code: 'CONTROL_USER_NOT_FOUND', message: 'Người dùng không tồn tại' });
    if (String(before.status) === status) return res.json({ success: true, data: { id, status, changed: false } });

    // Run the existing controller with a body that carries only the status change.
    const captured = await new Promise((resolve, reject) => {
      const proxyRes = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(payload) { resolve({ status: this.statusCode, payload }); return this; },
      };
      Promise.resolve(updateUserController.updateUser({ ...req, params: { id: String(id) }, body: { status }, _statusAuditHandled: true }, proxyRes, reject)).catch(reject);
    });
    if (captured.status >= 400) return res.status(captured.status).json(captured.payload);

    try {
      await AuditService.logActivity({
        userId: req.user.id,
        action: status === 'inactive' ? 'CONTROL_USER_LOCKED' : 'CONTROL_USER_UNLOCKED',
        entityType: 'user',
        entityId: id,
        description: `${status === 'inactive' ? 'Khóa' : 'Mở khóa'} tài khoản #${id} (${before.role}) từ Master Control`,
        metadata: { before: { status: before.status }, after: { status }, target_role: before.role, reason, actor_is_super_admin: req.user?.is_super_admin === true, request_id: req.requestId || null, reversible: true },
        req,
      });
    } catch (auditError) {
      console.error('[KTC] CONTROL_AUDIT_FAILED', { requestId: req.requestId || null, message: auditError?.message });
      return res.status(500).json({ success: false, code: 'CONTROL_AUDIT_FAILED', message: 'Đã đổi trạng thái nhưng không ghi được nhật ký; hãy kiểm tra Audit Center', data: { id, status, changed: true } });
    }
    return res.json({ success: true, data: { id, status, changed: true } });
  } catch (error) { return next(error); }
};
