'use strict';

// KTC Master Control Center API. Admin only.
//   auth (full DB-backed user check) -> role('admin') -> permission per module.
// Admin is the existing super-admin role (no new role). admin_ops, manager, lead and worker are
// rejected by role('admin') even if a permission override were granted. Everything here is read-only
// except PATCH /users/:id/status, which reuses the existing user update controller (reversible lock).
// The generic activity middleware does not cover this prefix, so writes are audited explicitly.

const router = require('express').Router();
const auth = require('../middleware/authMiddleware');
const role = require('../middleware/roleMiddleware');
const permission = require('../middleware/permissionMiddleware');
const AuditService = require('../services/auditService');
const control = require('../services/masterControlService');
const { updateAccountStatus } = require('../controllers/masterControlAccountController');
const { guardPrivilegedTarget } = require('../middleware/privilegedTargetGuard');

router.use(auth, role('admin'));

// The whole Master Control Center is Super Admin only (decision 2026-11-04). is_super_admin is set by
// the auth middleware from users.role in the database; a forged JWT/request cannot set it. Regular
// admins keep the existing /admin console. Denied attempts are audited.
router.use(async (req, res, next) => {
  if (req.user?.is_super_admin === true) return next();
  try {
    await AuditService.logActivity({
      userId: req.user?.id,
      action: 'SECURITY_MASTER_CONTROL_DENIED',
      entityType: 'master_control',
      entityId: null,
      description: `Từ chối ${req.method} ${String(req.originalUrl || '').split('?')[0]} (không phải Super Admin)`,
      metadata: { actor_role: req.user?.role || null, request_id: req.requestId || null },
      req,
    });
  } catch (error) { console.error('[KTC] MASTER_CONTROL_DENY_AUDIT_FAILED', { message: error?.message }); }
  return res.status(403).json({ success: false, code: 'SUPER_ADMIN_REQUIRED', message: 'Master Control Center chỉ dành cho Super Admin' });
});

const handle = (fn) => async (req, res, next) => {
  try {
    const data = await fn(req, res);
    if (!res.headersSent) res.json({ success: true, data });
  } catch (error) {
    if (error?.status && error?.isPublic) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    return next(error);
  }
};

const readiness = (req) => req.app?.locals?.runtimeReadiness || null;

router.get('/session', handle(async (req) => ({ id: req.user.id, username: req.user.username, role: req.user.role, isSuperAdmin: req.user.is_super_admin === true, access: 'master-control' })));
router.get('/overview', permission('DASHBOARD_VIEW'), handle((req) => control.getOverview({ readiness: readiness(req) })));
router.get('/users', permission('USER_VIEW'), handle((req) => control.listUsers(req.query)));
router.get('/users/:id', permission('USER_VIEW'), handle((req) => control.getUserDetail(req.params.id)));
router.get('/permissions/matrix', permission('PERMISSION_MANAGE'), handle(() => control.getAdminMatrix()));
router.get('/audit', permission('AUDIT_VIEW'), handle((req) => control.listAudit(req.query)));
router.get('/health', permission('SYSTEM_HEALTH_VIEW'), handle((req) => control.getHealth({ readiness: readiness(req) })));
router.get('/database/tables', permission('SYSTEM_HEALTH_VIEW'), handle(async () => ({ tables: await control.listTables(), sqlConsole: control.sqlConsoleStatus() })));
router.get('/database/tables/:name', permission('SYSTEM_HEALTH_VIEW'), handle((req) => control.describeTable(req.params.name)));
router.get('/configuration', permission('SYSTEM_HEALTH_VIEW'), handle(() => control.getConfiguration()));
router.get('/backup', permission('SYSTEM_HEALTH_VIEW'), handle(() => control.getBackupStatus()));

// Reversible account lock/unlock. Unlike PUT /api/users/:id (where status=inactive on a Lead is routed to
// permanent deletion), this endpoint only flips users.status through the existing update controller, which
// keeps its scope checks and revokes refresh sessions on deactivation. No row is deleted.
router.patch('/users/:id/status', permission('USER_EDIT'), guardPrivilegedTarget(), updateAccountStatus);

module.exports = router;
