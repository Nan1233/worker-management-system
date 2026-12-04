const router = require('express').Router();
const auth = require('../middleware/authMiddleware');
const fastAuth = require('../middleware/fastAuthMiddleware');
const role = require('../middleware/roleMiddleware');
const permission = require('../middleware/permissionMiddleware');
const validate = require('../middleware/validateRequest');
const c = require('../controllers/systemController');

// Badge và danh sách thông báo là API đọc, gọi thường xuyên. Chỉ xác minh JWT
// để tránh truy vấn users/workers lại trong lúc Render vừa deploy/cold start.
router.get('/notifications/unread-count', fastAuth, permission('NOTIFICATION_VIEW'), c.getUnreadNotificationCount);
router.get('/notifications', fastAuth, permission('NOTIFICATION_VIEW'), c.getNotifications);

// Các thao tác thay đổi dữ liệu vẫn kiểm tra trạng thái tài khoản đầy đủ.
router.patch('/notifications/read-all', auth, permission('NOTIFICATION_VIEW'), c.markAllNotificationsRead);
router.patch(
  '/notifications/:id/read',
  auth,
  permission('NOTIFICATION_VIEW'),
  validate({ id: { in: 'params', type: 'positiveInt', required: true } }),
  c.markNotificationRead
);
// Read-only session presence. Recent refresh activity is not a live online indicator.
router.get('/account-sessions', auth, role('admin'), permission('SYSTEM_HEALTH_VIEW'), async (req, res, next) => {
  try {
    const db = require('../config/db');
    const [rows] = await db.promise().query(`
      SELECT u.role, COUNT(DISTINCT u.id) AS valid_accounts,
        COUNT(DISTINCT CASE WHEN s.last_used_at >= DATE_SUB(NOW(), INTERVAL 15 MINUTE) THEN u.id END) AS recently_refreshed_accounts
      FROM user_sessions s
      JOIN users u ON u.id=s.user_id AND u.status='active'
      WHERE s.family_id IS NOT NULL AND s.revoked_at IS NULL
        AND s.consumed_at IS NULL AND s.expires_at>NOW()
        AND (u.role <> 'worker' OR EXISTS (SELECT 1 FROM workers w WHERE w.user_id=u.id AND w.status='active'))
      GROUP BY u.role ORDER BY u.role
    `);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: rows, recent_window_minutes: 15, measured_at: new Date().toISOString() });
  } catch (error) { next(error); }
});
router.get('/observability', auth, role('admin','manager'), permission('SYSTEM_HEALTH_VIEW'), c.getObservability);
router.get('/activities', auth, role('admin','admin_ops','manager','lead'), permission('AUDIT_VIEW'), c.getActivities);
router.get('/deleted-reports', auth, role('admin','admin_ops','manager','lead'), permission('AUDIT_VIEW'), c.getDeletedReports);

// Startup performance telemetry: anonymous and authenticated writes; administrator-only reads.
// No raw logs, device hostname, tokens or file paths are accepted.
const desktopStartupController = require('../controllers/desktopStartupController');
// Pre-login startup measurements. Strictly rate limited per source IP;
// untrusted data is schema-validated by the diagnostics service.
// The POST contains no auth token, cookie, hostname or private application data.
const { rateLimit } = require('express-rate-limit');
const { safeClientIp, hashKey } = require('../services/rateLimitIdentityService');
const anonymousStartupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 12,
  // In Cloudflare's Node.js adapter req.ip may be undefined. The default
  // express-rate-limit IP key generator is not safe in that environment.
  keyGenerator: (req) => `startup:${hashKey(safeClientIp(req), 'startup-ip')}`,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, code: 'STARTUP_TELEMETRY_RATE_LIMIT' },
});
router.post('/desktop-startup/anonymous', anonymousStartupLimiter, desktopStartupController.submitAnonymous);
router.post('/desktop-startup', auth, desktopStartupController.submitAuthenticated);
router.get('/desktop-startup/mine', auth, desktopStartupController.getMine);
router.get('/desktop-startup', auth, role('admin'), permission('SYSTEM_HEALTH_VIEW'), desktopStartupController.getAll);

const reportVersionPermission = (req,res,next) => {
  const role = String(req.user?.role || '').trim().toLowerCase();
  const type = String(req.query?.type || '').trim().toLowerCase();
  const requiredPermission = role === 'worker'
    ? 'WORKER_HISTORY'
    : type === 'temp' ? 'REPORT_PENDING_VIEW' : 'REPORT_APPROVED_VIEW';
  return permission(requiredPermission)(req,res,next);
};
router.get(
  '/reports/:id/versions',
  auth,
  role('admin', 'admin_ops', 'manager', 'lead', 'worker'),
  validate({ id: { in: 'params', type: 'positiveInt', required: true } }),
  reportVersionPermission,
  c.getReportVersions
);

module.exports = router;
