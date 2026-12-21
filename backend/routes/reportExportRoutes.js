const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const checkRole = require('../middleware/roleMiddleware');
const permission = require('../middleware/permissionMiddleware');
const { expensiveUserLimiter } = require('../middleware/rateLimiters');
const { exportRequestGuard } = require('../middleware/exportRequestGuard');
const { assertActorProcessAccess } = require('../services/processAuthorizationService');
const db = require('../config/db');
const validate = require('../middleware/validateRequest');
const companyExcelDataController = require('../controllers/companyExcelDataController');
const cloudflareExcelExportController = require('../controllers/cloudflareExcelExportController');
const {verify:verifyExcelProxy}=require('../services/excelProxyIsolationContract');
const { anyEnvEnabled } = require('../utils/featureFlags');

const roles = checkRole('admin', 'admin_ops', 'manager', 'lead');
const canExport = permission('REPORT_EXPORT');
const validateExcelDate = validate({ date:{required:true,type:'date'} });
const validateProcessExcelRequest = validate({ date:{required:true,type:'date'}, processId:{required:true,type:'number'} });
const requireGcProcessScope = async (req,res,next) => {
  try {
    // Resolve GC by its stable business code, not by an environment-specific numeric ID.
    const [rows] = await db.promise().query(
      "SELECT id FROM processes WHERE UPPER(TRIM(process_code))='GC' AND LOWER(COALESCE(status,'active')) IN ('active','enabled','1') ORDER BY id LIMIT 1"
    );
    const gcProcessId = Number(rows?.[0]?.id);
    if (!Number.isInteger(gcProcessId) || gcProcessId <= 0) {
      return res.status(503).json({success:false,code:'GC_PROCESS_NOT_CONFIGURED',message:'Không xác định được công đoạn Gia công để xuất Excel'});
    }
    await assertActorProcessAccess(req.user,gcProcessId,{action:'REPORT_EXPORT_GC'});
    return next();
  } catch (error) {
    return next(error);
  }
};
const requireRequestedProcessScope = (req,res,next) => assertActorProcessAccess(req.user,req.body?.processId,{action:'REPORT_EXPORT_PROCESS'}).then(()=>next()).catch(next);
const denyAdminOpsCompanyWide = (req,res,next) => req.user?.role === 'admin_ops'
  ? res.status(403).json({success:false,code:'PROCESS_SCOPE_FORBIDDEN',message:'Admin vận hành chỉ được xuất Excel trong phạm vi công đoạn được phân công'})
  : next();
const legacyServerExcelEnabled = () => {
  const requested = anyEnvEnabled([
    'ENABLE_PROCESS_EXCEL_EXPORT',
    'ENABLE_SERVER_COMPANY_EXCEL',
    'ENABLE_SERVER_HEAVY_EXCEL'
  ]);

  if (!requested) return false;

  const isRender = Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID);
  const allowOnRender = anyEnvEnabled(['ALLOW_RENDER_HEAVY_EXCEL']);
  return !isRender || allowOnRender;
};

function disabled(req, res) {
  return res.status(503).json({
    success: false,
    code: 'DESKTOP_EXCEL_REQUIRED',
    message: 'Xuất workbook được thực hiện trên ứng dụng Desktop để bảo vệ RAM máy chủ.'
  });
}

// Node/Render-only controllers must not be statically imported into the
// Cloudflare Worker bundle. Resolve them only when a real Node request needs
// them, using eval(require) so Wrangler does not follow the dependency graph.
function runtimeRequire(modulePath) {
  // eslint-disable-next-line no-eval
  const nodeRequire = eval('require');
  return nodeRequire(modulePath);
}

function desktopController() {
  return runtimeRequire('../controllers/desktopExcelExportController');
}

function legacyController() {
  return runtimeRequire('../controllers/legacyExcelExportCompatController');
}

// Keep lazy Node loading and synchronous error forwarding for these routes.
function nodeHandler(loadController, method, requireLegacyEnabled = false) {
  return (req, res, next) => {
    if (requireLegacyEnabled && !legacyServerExcelEnabled()) return disabled(req, res);
    try { return loadController()[method](req, res, next); }
    catch (error) { return next(error); }
  };
}

function excelJobController() {
  return runtimeRequire('../controllers/excelJobController');
}

function isCloudflareWorker() {
  return String(process.env.KTC_CLOUDFLARE_WORKER || '').toLowerCase() === 'true';
}

function requireTrustedExcelProxy(path) {
  return (req,res,next)=>{
    if (isCloudflareWorker()) return res.status(403).json({success:false,code:'EXCEL_PROXY_AUTH_FAILED'});
    return Promise.resolve().then(() => verifyExcelProxy(req,path,process.env))
      .then(() => next())
      .catch((error) => res.status(error.code === 'EXCEL_TARGET_NOT_CONFIGURED' ? 503 : 403)
        .json({success:false,code:error.code === 'EXCEL_PROXY_REPLAY_REJECTED' ? 'EXCEL_PROXY_REPLAY_REJECTED' : 'EXCEL_PROXY_AUTH_FAILED'}));
  };
}

function rejectDirectRenderExcel(req,res,next) {
  // Render accepts Excel only through the signed, replay-protected private routes.
  if (!isCloudflareWorker() && (process.env.RENDER || process.env.RENDER_SERVICE_ID ||
      ['test','production'].includes(String(process.env.KTC_ENVIRONMENT || '')))) {
    return res.status(403).json({success:false,code:'EXCEL_PROXY_REQUIRED'});
  }
  return next();
}

function callNodeExport(req, res, next, loadController, method) {
  res.setHeader('X-KTC-Excel-Backend', 'node-render');
  return loadController()[method](req, res, next);
}

function exportExcelController(req, res, next) {
  // Public Cloudflare request -> proxy to Render.
  // Private Worker -> Render request -> execute Node/ExcelJS locally on Render.
  if (isCloudflareWorker()) {
    return cloudflareExcelExportController.exportGiaCongExcel(req, res, next);
  }
  return callNodeExport(req, res, next, legacyController, 'exportGiaCongExcel');
}

function exportProcessExcelController(req, res, next) {
  if (isCloudflareWorker()) {
    return cloudflareExcelExportController.exportProcess(req, res, next);
  }
  return callNodeExport(req, res, next, desktopController, 'exportProcess');
}

const { createBrowserV6DataHandler } = require('../services/browserV6DataHandler');
const { PROCESS_CODES } = require('../services/bulkCompanyExcelDataService');
const browserV6Data = createBrowserV6DataHandler({
  query: (sql, params) => db.promise().query(sql, params).then(([rows]) => rows),
  assertAccess: assertActorProcessAccess,
  buildData: companyExcelDataController._buildCompanyData,
  codes: PROCESS_CODES
});
router.get('/export-excel/browser-v6/status', authMiddleware, roles, canExport, (req,res) => {
  res.setHeader('Cache-Control','private, no-store');
  return res.json({success:true,enabled:process.env.KTC_BROWSER_V6_EXCEL_ENABLED === 'true'});
});
router.post('/export-excel/browser-v6/data', authMiddleware, roles, canExport,
  exportRequestGuard, expensiveUserLimiter, (req, res, next) => {
    if (process.env.KTC_BROWSER_V6_EXCEL_ENABLED !== 'true') return disabled(req, res);
    return browserV6Data(req, res, next);
  });

const { createBrowserV6TemplateHandler } = require('../services/browserV6TemplateHandler');
const browserV6Template = createBrowserV6TemplateHandler({
  query: (sql, params) => db.promise().query(sql, params).then(([rows]) => rows),
  assertAccess: assertActorProcessAccess,
  readTemplate: async name => globalThis.__KTC_PRIVATE_V6_TEMPLATES?.[name]
});
router.post('/export-excel/browser-v6/template', authMiddleware, roles, canExport,
  expensiveUserLimiter, (req,res,next) => {
    if (process.env.KTC_BROWSER_V6_EXCEL_ENABLED !== 'true') return disabled(req,res);
    return browserV6Template(req,res,next);
  });

router.get('/export-excel/company-status', authMiddleware, roles, canExport, denyAdminOpsCompanyWide, (req, res) => res.json({
  success: true,
  version: 'desktop-monthly-excel',
  mode: 'DESKTOP_JSON_ONLY',
  serverHeavyExcel: false
}));

router.get('/export-excel/company-data', authMiddleware, roles, canExport, denyAdminOpsCompanyWide, companyExcelDataController.get);
router.get('/export-excel/processes', rejectDirectRenderExcel, authMiddleware, roles, canExport, nodeHandler(desktopController, 'listProcesses'));

// Cloudflare Workers do not render XLSX locally. They proxy the authenticated
// export request to the Node/Render backend, where ExcelJS and the template
// filesystem are available.
router.post('/export-excel', rejectDirectRenderExcel, authMiddleware, roles, canExport, requireGcProcessScope, exportRequestGuard, expensiveUserLimiter, validateExcelDate, exportExcelController);
router.post('/export-excel/process', rejectDirectRenderExcel, authMiddleware, roles, canExport, requireRequestedProcessScope, exportRequestGuard, expensiveUserLimiter, validateProcessExcelRequest, exportProcessExcelController);

// Kept as explicit Node/Render targets for compatibility with older clients.
// Only signed private endpoints are accepted on Render; marker alone is ignored.
router.post('/export-excel/render-proxy', requireTrustedExcelProxy('/reports/export-excel/render-proxy'), authMiddleware, roles, canExport, requireGcProcessScope, exportRequestGuard, expensiveUserLimiter, validateExcelDate, (req, res, next) => {
  try {
    return callNodeExport(req, res, next, legacyController, 'exportGiaCongExcel');
  } catch (error) { return next(error); }
});
router.post('/export-excel/process/render-proxy', requireTrustedExcelProxy('/reports/export-excel/process/render-proxy'), authMiddleware, roles, canExport, requireRequestedProcessScope, exportRequestGuard, expensiveUserLimiter, validateProcessExcelRequest, (req, res, next) => {
  try {
    return callNodeExport(req, res, next, desktopController, 'exportProcess');
  } catch (error) { return next(error); }
});

router.get('/export-excel/company-files', rejectDirectRenderExcel, authMiddleware, roles, canExport, denyAdminOpsCompanyWide, nodeHandler(desktopController, 'listCompanyFiles'));
router.post('/export-excel/company-build-all', rejectDirectRenderExcel, authMiddleware, roles, canExport, denyAdminOpsCompanyWide, exportRequestGuard, expensiveUserLimiter, validateExcelDate, nodeHandler(desktopController, 'buildAllCompanyFiles', true));
router.post('/export-excel/company-file', rejectDirectRenderExcel, authMiddleware, roles, canExport, denyAdminOpsCompanyWide, exportRequestGuard, expensiveUserLimiter, validate({ date:{required:true,type:'date'}, groupCode:{required:true,type:'string'} }), nodeHandler(desktopController, 'exportCompanyFile', true));
router.post('/export-excel/jobs', rejectDirectRenderExcel, authMiddleware, roles, canExport, denyAdminOpsCompanyWide, exportRequestGuard, expensiveUserLimiter, nodeHandler(excelJobController, 'create', true));
router.get('/export-excel/jobs', rejectDirectRenderExcel, authMiddleware, roles, canExport, denyAdminOpsCompanyWide, nodeHandler(excelJobController, 'list'));
router.get('/export-excel/jobs/:jobId', rejectDirectRenderExcel, authMiddleware, roles, canExport, denyAdminOpsCompanyWide, nodeHandler(excelJobController, 'get'));
router.get('/export-excel/jobs/:jobId/download', rejectDirectRenderExcel, authMiddleware, roles, canExport, denyAdminOpsCompanyWide, nodeHandler(excelJobController, 'download'));

module.exports = router;
