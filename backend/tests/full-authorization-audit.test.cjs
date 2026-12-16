const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('full authorization audit: sensitive routes have authentication + role/permission boundaries', () => {
  const routes = {
    users: read('routes/userRoutes.js'),
    workers: read('routes/workerRoutes.js'),
    production: read('routes/productionRoutes.js'),
    temp: read('routes/productionTempRoutes.js'),
    master: read('routes/adminMasterRoutes.js'),
    managerMaster: read('routes/managerMasterRoutes.js'),
    governance: read('routes/governanceRoutes.js'),
    permissions: read('routes/permissionRoutes.js'),
    system: read('routes/systemRoutes.js'),
    excelMaster: read('routes/excelMasterSyncRoutes.js'),
    export: read('routes/reportExportRoutes.js'),
    events: read('routes/machineProductionEventRoutes.js'),
  };

  assert.match(routes.users, /router\.use\(verifyToken,\s*checkRole\('admin','admin_ops','manager','lead'\)\)/);
  assert.match(routes.workers, /permission\("USER_VIEW"\)/);
  assert.match(routes.workers, /permission\("USER_EDIT"\)/);
  assert.match(routes.production, /REPORT_APPROVED_VIEW/);
  assert.match(routes.production, /REPORT_APPROVED_EDIT/);
  assert.match(routes.production, /REPORT_DELETE/);
  assert.match(routes.temp, /REPORT_APPROVE/);
  assert.match(routes.temp, /REPORT_PENDING_EDIT/);
  assert.match(routes.master, /masterPermission/);
  assert.match(routes.managerMaster, /permission\('MASTER_VIEW','MASTER_EDIT'\)/);
  assert.match(routes.governance, /permission\('GOVERNANCE_VIEW'\)/);
  assert.match(routes.permissions, /role\('admin'\),permission\('PERMISSION_MANAGE'\)/);
  assert.match(routes.system, /SYSTEM_HEALTH_VIEW/);
  assert.match(routes.system, /AUDIT_VIEW/);
  assert.match(routes.excelMaster, /permission\('EXCEL_MASTER_SYNC'\)/);
  assert.match(routes.export, /REPORT_EXPORT/);
  assert.match(routes.events, /REPORT_APPROVE/);
});

test('full authorization audit: no management master route bypasses functional permission', () => {
  const adminMaster = read('routes/adminMasterRoutes.js');
  const managerMaster = read('routes/managerMasterRoutes.js');
  assert.match(adminMaster, /managerMasterAccess,masterPermission/);
  assert.doesNotMatch(managerMaster, /if\(isManagerMaster\(req\)\) return next\(\)/);
  assert.match(adminMaster, /masterPermission/);
  assert.match(managerMaster, /permission\('MASTER_VIEW','MASTER_EDIT'\)/);
});

test('full authorization audit: actor process access covers worker + management roles', () => {
  const auth = read('services/processAuthorizationService.js');
  assert.match(auth, /async function assertActorProcessAccess/);
  assert.match(auth, /role === 'worker' \? 'worker_processes' : 'manager_processes'/);
  assert.match(auth, /if \(role === 'admin'\) return true/);
  assert.match(auth, /PROCESS_SCOPE_FORBIDDEN/);
});

test('full authorization audit: worker management reads/writes are process-scoped', () => {
  const worker = read('controllers/workerController.js');
  assert.match(worker, /manager_processes mp ON mp\.process_id=wp\.process_id AND mp\.manager_id=\?/);
  assert.match(worker, /assertUserManagementScope\(req\.user/);
  assert.match(worker, /WORKER_TRAINING_PERCENT_UPDATE/);
});

test('full authorization audit: master catalog APIs cannot read another process', () => {
  for (const file of ['routes/machineRoutes.js','routes/productStandardRoutes.js','routes/defectRoutes.js','routes/deductionRoutes.js']) {
    const src = read(file);
    assert.match(src, /permission\("MASTER_VIEW","WORKER_ENTRY"\),processAccess,/);
    if (file.includes('productStandard')) {
      assert.match(src, /require\("\.\.\/middleware\/productStandardProcessAccess"\)/);
      assert.match(read('middleware/productStandardProcessAccess.js'), /await assertActorProcessAccess\(req\.user,processId\)/);
    } else {
      assert.match(src, /require\("\.\.\/middleware\/createProcessAccess"\)/);
      assert.match(src, /const processAccess=createProcessAccess\(req=>req\.(?:query\.process_id|params\.id)\)/);
      assert.match(read('middleware/createProcessAccess.js'), /assertActorProcessAccess\(req\.user,selectProcessId\(req\)\)/);
    }
  }
});

test('full authorization audit: cron queue endpoint is secret-gated', () => {
  const route = read('routes/syncJobRoutes.js');
  const controller = read('controllers/syncJobController.js');
  assert.match(route, /router\.post\("\/process", controller\.process\)/);
  assert.match(controller, /SYNC_CRON_SECRET/);
  assert.match(controller, /x-cron-secret/);
  assert.match(controller, /status\(403\)/);
});

test('full authorization audit: period-lock authorization contracts are absent from active code', () => {
  const permissionService = read('services/permissionService.js');
  const governanceRoutes = read('routes/governanceRoutes.js');
  const governance = read('controllers/governanceController.js');
  assert.doesNotMatch(permissionService, /PERIOD_LOCK|PERIOD_UNLOCK/);
  assert.doesNotMatch(governanceRoutes, /period-locks|PERIOD_LOCK|PERIOD_UNLOCK/);
  assert.doesNotMatch(governance, /reporting_period_locks|REPORTING_PERIOD_LOCKED/);
});

test('full authorization audit: frontend never injects manager defaults into Lead', () => {
  const guard = fs.readFileSync(path.join(__dirname, '../../frontend/src/routes/PermissionRoute.tsx'), 'utf8');
  const layout = fs.readFileSync(path.join(__dirname, '../../frontend/src/layouts/ManagementLayout.tsx'), 'utf8');
  const router = fs.readFileSync(path.join(__dirname, '../../frontend/src/routes/AppRouter.tsx'), 'utf8');
  assert.doesNotMatch(guard, /temporaryManagerView|defaultPermissionsForRole\(['"]manager/);
  assert.doesNotMatch(layout, /temporaryManagerView|managerPermissions=defaultPermissionsForRole/);
  assert.match(layout, /item\.roles\.includes\(role\)&&can\(item\.permission\)/);
  assert.match(router, /<PrivateRoute allowedRoles=\{\["manager"\]\}><ManagementLayout role="manager"/);
});

test('full authorization audit: frontend permission catalog matches backend catalog', () => {
  const backend = read('services/permissionService.js');
  const frontend = fs.readFileSync(path.join(__dirname, '../../frontend/src/security/permissions.ts'), 'utf8');
  const backendCodes = [...backend.matchAll(/\['([A-Z_]+)'/g)].map((m) => m[1]);
  const frontendCodes = [...frontend.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
  for (const code of new Set(backendCodes)) assert.ok(frontendCodes.includes(code), `frontend missing ${code}`);
  assert.doesNotMatch(frontend, /FORMULA_VIEW|FORMULA_EDIT|PERIOD_LOCK|PERIOD_UNLOCK/);
});

test('authentication and role middleware do not emit debug logs containing user identity or request URLs', () => {
  const auth = read('middleware/authMiddleware.js');
  const role = read('middleware/roleMiddleware.js');
  assert.doesNotMatch(auth, /\[AUTH DEBUG\]/);
  assert.doesNotMatch(role, /\[AUTH DEBUG\]/);
  assert.doesNotMatch(auth, /console\.(?:info|log|warn)\([^\n]*req\.originalUrl/);
  assert.doesNotMatch(role, /console\.(?:info|log|warn)\([^\n]*req\.originalUrl/);
});

test('Cloudflare test Worker configuration redacts query strings from observability logs', () => {
  const config = read('wrangler.jsonc');
  assert.match(config, /"observability"\s*:\s*\{[^}]*"redact_query_string"\s*:\s*true/);
});


test('approved report edits require an explicit audit reason at the API boundary', () => {
  const routes = read('routes/productionRoutes.js');
  assert.match(routes, /const ensureApprovedEditReason=\(req,res,next\)=>\{/);
  assert.match(routes, /if\(!reason\)return res\.status\(422\)\.json\(\{success:false,code:"CHANGE_REASON_REQUIRED"/);
  assert.match(routes, /permission\("REPORT_APPROVED_EDIT"\),ensureApprovedEditReason,approvedReportEditLock/);
  assert.doesNotMatch(routes, /req\.body\.reason=String\(req\.body\.reason\|\|req\.body\.change_reason\|\|"Cập nhật báo cáo đã duyệt"\)/);
});

test('production report detail controllers enforce worker ownership and manager process scope', () => {
  const approved = read('controllers/productionController.js');
  const detail = read('controllers/productionTempManagementController.js');
  const tempModel = read('models/productionTempReadModel.js');
  assert.match(approved, /if\(role==='worker'\)\s*\{\s*try\s*\{\s*assertWorkerOwnership\(req\.user,minimal\.worker_id\)/);
  assert.match(approved, /assertProcessScope\(req\.user,minimal\.process_id/);
  assert.match(detail, /req\.user\?\.role === "worker" && Number\(data\.worker_id\) !== Number\(req\.user\?\.worker_id\)/);
  assert.match(detail, /ProductionTemp\.canManageReport\(reportId, req\.user\.id/);
  assert.match(tempModel, /EXISTS \(SELECT 1 FROM manager_processes mp WHERE mp\.process_id=pr\.process_id AND mp\.manager_id=\?\)/);
  assert.match(tempModel, /pr\.status='approved'/);
});

test('production report bulk approval resolves authorization from persisted report IDs, not client process claims', () => {
  const controller = read('controllers/productionTempManagementController.js');
  assert.match(controller, /await assertReviewProcessesScope\(req\.user, ids, "REPORT_APPROVE"\)/);
  assert.match(controller, /ReviewService\.approveSelected\(targets, reviewerId/);
  assert.doesNotMatch(controller, /req\.body\.process_ids/);
});

test('production report routes apply authentication, role, functional permission and edit serialization', () => {
  const approved = read('routes/productionRoutes.js');
  const pending = read('routes/productionTempRoutes.js');
  assert.match(approved, /router\.get\("\/:id",verifyToken,checkRole\([^;]+getReportDetail\)/);
  assert.match(approved, /permission\("REPORT_APPROVED_EDIT"\),ensureApprovedEditReason,approvedReportEditLock/);
  assert.match(approved, /permission\("REPORT_DELETE"\),deleteReport/);
  assert.match(pending, /router\.put\("\/:id",authMiddleware,checkRole\([^;]+leadPendingReportEditScope,notifyWorkerOnTempEdit,controller\.updateTempReport/);
  assert.match(pending, /denyAdminOpsPendingEdit/);
  assert.match(pending, /router\.post\("\/approve-selected".*permission\("REPORT_APPROVE"\)/);
  assert.match(pending, /router\.post\("\/reject-selected".*permission\("REPORT_APPROVE"\)/);
});
