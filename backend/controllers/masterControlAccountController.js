'use strict';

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
    // Run the existing controller with a body that carries only the status change.
    const captured = await new Promise((resolve, reject) => {
      const proxyRes = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(payload) { resolve({ status: this.statusCode, payload }); return this; },
      };
      Promise.resolve(updateUserController.updateUser({ ...req, params: { id: String(id) }, body: { status }, _masterControlStatusAudit: { reason } }, proxyRes, reject)).catch(reject);
    });
    if (captured.status >= 400) return res.status(captured.status).json(captured.payload);

    return res.json({ success: true, data: { id, status, changed: captured.payload.changed === true } });
  } catch (error) { return next(error); }
};
