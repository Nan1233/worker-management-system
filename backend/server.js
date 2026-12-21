const crypto = require("crypto");
const runtimeMetrics = require("./services/runtimeMetrics");
const { logProductionIndexAudit } = require("./services/productionIndexAuditService");
const { startProductionIndexAuditScheduler } = require("./services/indexAuditScheduler");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
require("dotenv").config();
const db = require("./config/db");
const machineModel = require("./models/machineModel");
const productStandardModel = require("./models/productStandardModel");
const Defect = require("./models/defectModel");
const { TTL, getOrLoadMasterData } = require("./utils/masterDataCache");
const authRoutes = require("./routes/authRoutes");
const userRoutes = require("./routes/userRoutes");
const workerRoutes = require("./routes/workerRoutes");
const productionRoutes = require("./routes/productionRoutes");
const productionTempRoutes = require("./routes/productionTempRoutes");
const managerRoutes = require("./routes/managerRoutes");
const reportExportRoutes = require("./routes/reportExportRoutes");
const defectRoutes = require("./routes/defectRoutes");
const deductionRoutes = require("./routes/deductionRoutes");
const machineRoutes = require("./routes/machineRoutes");
const productStandardRoutes = require("./routes/productStandardRoutes");
const syncJobRoutes = require("./routes/syncJobRoutes");
const systemRoutes = require("./routes/systemRoutes");
const permissionRoutes = require("./routes/permissionRoutes");
const adminMasterRoutes = require("./routes/adminMasterRoutes");
const formulaSettingsRoutes = require("./routes/formulaSettingsRoutes");
const dashboardRoutes = require("./routes/dashboardRoutes");
const machineProductionEventRoutes = require("./routes/machineProductionEventRoutes");
const networkAccessRoutes = require("./routes/networkAccessRoutes");
const mobileRoutes = require("./routes/mobileRoutes");
const governanceRoutes = require("./routes/governanceRoutes");
const excelMasterSyncRoutes = require("./routes/excelMasterSyncRoutes");
const { validateEnvironment } = require("./config/validateEnvironment");
const { assertDatabaseSchemaReady, toSafeSchemaDiagnostics } = require("./services/databaseSchemaService");
const { globalApiLimiter } = require("./middleware/rateLimiters");
const { resolveTrustProxySetting } = require("./services/proxyTrustPolicy");
const { resolveRouteModule } = require("./utils/routeModule");
const excelExportJobQueue = require("./services/excelExportJobQueue");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === "production";
const isCloudflareWorker = String(process.env.KTC_CLOUDFLARE_WORKER || "").toLowerCase() === "true";

function parseCorsOrigins() {
  const configured = String(process.env.CORS_ORIGINS || "").split(",").map(v => v.trim()).filter(Boolean);
  const defaults = isProduction
    ? ["https://localhost", "capacitor://localhost"]
    : ["http://localhost:5173", "https://localhost", "capacitor://localhost"];
  return new Set([...defaults, ...configured]);
}
const allowedOrigins = parseCorsOrigins();
app.set("trust proxy", resolveTrustProxySetting(process.env));
app.disable("x-powered-by");
app.set("etag", "weak");
app.use((req, res, next) => { const rawRequestId = String(req.get("X-Request-Id") || "").trim(); const requestId = /^[A-Za-z0-9._:-]{1,120}$/.test(rawRequestId) ? rawRequestId : crypto.randomUUID(); const startedAt = process.hrtime.bigint(); req.requestId = requestId; res.setHeader("X-Request-Id", requestId); const originalEnd = res.end; res.end = function patchedEnd(...args) { const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6; if (!res.headersSent) res.setHeader("Server-Timing", `app;dur=${durationMs.toFixed(1)}`); return originalEnd.apply(this, args); }; let recorded = false; const record = (aborted = false) => { if (recorded) return; recorded = true; const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6; const requestPath = String(req.originalUrl || req.path || "").split("?")[0]; runtimeMetrics.recordHttp({ requestId, method: req.method, path: requestPath, status: aborted ? 499 : res.statusCode, durationMs }); if (aborted || !isProduction || res.statusCode >= 400 || durationMs >= 1000) console.log(JSON.stringify({ type: "http", requestId, method: req.method, path: requestPath, status: res.statusCode, durationMs: Math.round(durationMs), aborted })); }; res.once("finish", () => record()); res.once("close", () => record(!res.writableFinished)); next(); });
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" }, contentSecurityPolicy: isProduction ? undefined : false, referrerPolicy: { policy: "strict-origin-when-cross-origin" }, hsts: isProduction ? { maxAge: 15552000, includeSubDomains: true, preload: false } : false }));
app.use((_req, res, next) => { res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()"); next(); });
app.use(cors({ origin(origin, callback) { if (!origin || allowedOrigins.has(origin)) return callback(null, true); const error = new Error("Nguồn truy cập không được phép bởi CORS"); error.status = 403; error.code = "CORS_ORIGIN_DENIED"; error.isPublic = true; return callback(error); }, methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"], allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key", "X-Cron-Secret", "X-Request-Id", "X-Frontend-Version", "Cache-Control", "Pragma"], exposedHeaders: ["X-Request-Id", "Server-Timing", "Retry-After"], credentials: true, maxAge: 86400 }));
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || "768kb", strict: true }));
app.use(express.urlencoded({ extended: false, limit: process.env.URLENCODED_BODY_LIMIT || "128kb", parameterLimit: Number(process.env.URLENCODED_PARAMETER_LIMIT || 1000) }));
app.use((req, res, next) => { const maxQueryLength = Number(process.env.MAX_QUERY_STRING_LENGTH || 4096); if (req.originalUrl.split("?")[1]?.length > maxQueryLength) return res.status(414).json({ success: false, code: "QUERY_STRING_TOO_LONG", message: "Query quá dài" }); next(); });
app.use("/api", globalApiLimiter);
app.use("/api", (req, res, next) => { res.setHeader("Cache-Control", "private, no-store"); next(); });
app.use("/api", require("./middleware/activityAuditMiddleware"));
app.get("/api/health/live", (_req, res) => res.set("Cache-Control", "no-store").json({ success: true, service: "ktc-api", status: "live", uptimeSeconds: Math.round(process.uptime()), version: process.env.KTC_BACKEND_VERSION || process.env.npm_package_version || "unknown" }));
const runtimeReadiness = { ready: false, initializing: false, startedAt: null, readyAt: null, database: "starting", databaseLatencyMs: null, schemaReady: false, schemaStatus: "STARTING", schemaContractVersion: 26, errorCode: null, errorMessage: null, missingTables: [], missingColumns: [] };
// Shared with the admin-only Master Control health/overview endpoints (read-only).
app.locals.runtimeReadiness = runtimeReadiness;
async function readinessHandler(_req, res) {
  res.setHeader("Cache-Control", "no-store");
  const version = require("./config/version");

  // Cloudflare Workers creates request-serving isolates independently.
  // A readiness check must actively initialize this isolate instead of relying
  // on a previous in-memory startup callback.
  if (!runtimeReadiness.ready && !runtimeReadiness.initializing) {
    void initializeRuntime();
  }

  if (!runtimeReadiness.ready) {
    res.setHeader('Retry-After', '5');
    return res.status(503).json({
      success: false,
      service: "ktc-api",
      status: "not_ready",
      database: runtimeReadiness.database,
      databaseLatencyMs: runtimeReadiness.databaseLatencyMs,
      schemaReady: runtimeReadiness.schemaReady,
      schemaStatus: runtimeReadiness.schemaStatus,
      schemaContractVersion: runtimeReadiness.schemaContractVersion,
      errorCode: runtimeReadiness.errorCode,
      initializing: runtimeReadiness.initializing,
      errorMessage: runtimeReadiness.errorCode ? "Hệ thống chưa sẵn sàng" : null,
      // Structural diff of the last completed verification. Readiness fails on
      // these two lists, so returning them makes DATABASE_CONTRACT_INVALID
      // diagnosable without a deploy-time log dive. /api/health/ready is
      // unauthenticated, so this stays behind an explicit opt-in that only the
      // test worker config sets; without it the payload is unchanged.
      ...(String(process.env.KTC_EXPOSE_SCHEMA_DIAGNOSTICS || "").toLowerCase() === "true"
        ? {
            missingTables: runtimeReadiness.missingTables || [],
            missingColumns: runtimeReadiness.missingColumns || []
          }
        : {}),
      appVersion: version.backendVersion
    });
  }

  return res.json({
    success: true,
    service: "ktc-api",
    status: "ready",
    database: runtimeReadiness.database,
    databaseLatencyMs: runtimeReadiness.databaseLatencyMs,
    schemaReady: true,
    schemaStatus: runtimeReadiness.schemaStatus,
    schemaContractVersion: runtimeReadiness.schemaContractVersion,
    startupMs:
      runtimeReadiness.readyAt && runtimeReadiness.startedAt
        ? runtimeReadiness.readyAt - runtimeReadiness.startedAt
        : null,
    appVersion: version.backendVersion
  });
}
app.get("/api/health/ready", readinessHandler);
app.get("/api/health", readinessHandler);
app.use("/api", (req, res, next) => { if (String(process.env.KTC_MAINTENANCE_MODE || "").toUpperCase() !== "RESTORE") return next(); if (["GET", "HEAD", "OPTIONS"].includes(String(req.method || "").toUpperCase())) return next(); return res.status(503).json({ success: false, code: "MAINTENANCE_RESTORE", message: "Hệ thống đang ở chế độ khôi phục dữ liệu" }); });

const mount = (path, route, name) => app.use(path, resolveRouteModule(route, name));
mount("/api/mobile", mobileRoutes, "mobileRoutes");
app.use("/api/network", resolveRouteModule(networkAccessRoutes, "networkAccessRoutes"));
mount("/api/dashboard", dashboardRoutes, "dashboardRoutes");
mount("/api/machine-production-events", machineProductionEventRoutes, "machineProductionEventRoutes");
mount("/api/machines", machineRoutes, "machineRoutes");
mount("/api/product-standards", productStandardRoutes, "productStandardRoutes");
mount("/api/auth", authRoutes, "authRoutes");
mount("/api/users", userRoutes, "userRoutes");
mount("/api/workers", workerRoutes, "workerRoutes");
mount("/api/production", productionRoutes, "productionRoutes");
mount("/api/production-temp", productionTempRoutes, "productionTempRoutes");
mount("/api/manager", managerRoutes, "managerRoutes");
mount("/api/reports", reportExportRoutes, "reportExportRoutes");
mount("/api/sync-jobs", syncJobRoutes, "syncJobRoutes");
mount("/api/version", require("./routes/versionRoutes"), "versionRoutes");
mount("/api/system", systemRoutes, "systemRoutes");
mount("/api/permissions", permissionRoutes, "permissionRoutes");
mount("/api/admin/control", require("./routes/adminControlRoutes"), "adminControlRoutes");
mount("/api/admin/master", adminMasterRoutes, "adminMasterRoutes");
mount("/api/formula-settings", formulaSettingsRoutes, "formulaSettingsRoutes");
mount("/api/governance", governanceRoutes, "governanceRoutes");
mount("/api/excel-master-sync", excelMasterSyncRoutes, "excelMasterSyncRoutes");
mount("/api", defectRoutes, "defectRoutes");
mount("/api", deductionRoutes, "deductionRoutes");
app.get("/", (_req, res) => res.json({ success: true, message: "Backend is running" }));
app.use((req, res) => res.status(404).json({ success: false, message: "API không tồn tại" }));
app.use((error, req, res, next) => {
  const rawStatus = Number(error?.status || error?.statusCode || 500);
  let status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;
  let code = /^[A-Za-z0-9_:-]{1,100}$/.test(String(error?.code || "")) ? String(error.code) : "INTERNAL_SERVER_ERROR";
  let message;
  if (error?.type === "entity.too.large" || status === 413) {
    status = 413; code = "PAYLOAD_TOO_LARGE"; message = "Dữ liệu gửi lên vượt quá giới hạn cho phép";
  } else if (error?.type === "entity.parse.failed" || (error instanceof SyntaxError && status === 400)) {
    status = 400; code = "INVALID_JSON"; message = "Dữ liệu JSON không hợp lệ";
  } else {
    message = error?.isPublic ? error.message : isProduction ? "Lỗi máy chủ" : error?.message || "Lỗi máy chủ";
  }
  console.error(JSON.stringify({
    type: "api_error", requestId: req.requestId, method: req.method,
    status, code, headersSent: res.headersSent
  }));
  if (res.headersSent) return next(error);
  return res.status(status).json({ success: false, code, message, request_id: req.requestId });
});
let databaseKeepAliveTimer = null;
async function warmFrequentlyUsedMasterData() { try { const [processRows] = await db.promise().query("SELECT id FROM processes WHERE status = 'active' ORDER BY id LIMIT 20"); for (const row of processRows) { const processId = Number(row.id); await getOrLoadMasterData(`machines:${processId}`, TTL.machines, () => machineModel.findByProcess(processId)); await getOrLoadMasterData(`product-standards:${processId}`, TTL.productStandards, () => productStandardModel.findByProcess(processId)); await getOrLoadMasterData(`defects:${processId}`, TTL.defects, () => Defect.getByProcess(processId)); } console.log(`Master data warmed for ${processRows.length} processes`); } catch (error) { console.warn(`Master data warmup skipped: ${error.message}`); } }
function startDatabaseKeepAlive() {
  const configured = Number(process.env.DB_KEEPALIVE_INTERVAL_MS || 240000);
  const intervalMs = Number.isFinite(configured) ? Math.min(2147483647, Math.max(60000, configured)) : 240000;
  let running = false;
  databaseKeepAliveTimer = setInterval(async () => {
    if (running) return;
    running = true;
    const started = Date.now();
    try {
      await db.promise().query({ sql: "SELECT 1 AS ok", timeout: 5000 });
      const durationMs = Date.now() - started;
      if (durationMs >= 1000) console.warn(JSON.stringify({ type: "database_keepalive_slow", durationMs }));
    } catch (error) {
      const rawCode = String(error?.code || "");
      const code = /^[A-Za-z0-9_:-]{1,100}$/.test(rawCode) ? rawCode : "DATABASE_KEEPALIVE_FAILED";
      console.warn(JSON.stringify({ type: "database_keepalive_failed", code, durationMs: Date.now() - started }));
    } finally {
      running = false;
    }
  }, intervalMs);
  databaseKeepAliveTimer.unref?.();
}
let server; let startupFailureTimer = null; let runtimeStartupRetryAt = 0;
// NOTE: errorCode/errorMessage are deliberately NOT cleared on entry. The
// readiness handler fires this function without awaiting it, so clearing here
// wiped the previous failure's reason before the 503 payload was serialised,
// reporting errorCode:null alongside a stale DATABASE_CONTRACT_INVALID. They
// are cleared only once initialization actually succeeds.
async function initializeRuntime() { if (runtimeReadiness.initializing || runtimeReadiness.ready || (isCloudflareWorker && Date.now() < runtimeStartupRetryAt)) return; runtimeReadiness.initializing = true; const invocationStartedAt = Date.now(); runtimeReadiness.startedAt = invocationStartedAt; const timing = {}; try { const fastStartup = isCloudflareWorker && process.env.KTC_ENVIRONMENT === "test"; let schema; if (fastStartup && process.env.KTC_TEST_STARTUP_MIGRATION === "true") { if (process.env.DB_NAME !== "worker_management_test") throw new Error("TEST_MIGRATION_DATABASE_MISMATCH"); const migrationEnv = { KTC_ENVIRONMENT: "test", KTC_TEST_SEED_ENABLED: "true", KTC_TEST_SEED_DATABASE: "worker_management_test" }; try { await require("./scripts/provisionTestSeedLedger").provisionTestSeedLedger(db.promise(), migrationEnv); } catch { throw new Error("TEST_STARTUP_MIGRATION_FAILED"); } } if (fastStartup) { const schemaStartedAt = Date.now(); schema = await assertDatabaseSchemaReady({ startupOnly: true }); timing.databaseMs = schema.databaseLatencyMs; timing.schemaMs = Math.max(0, Date.now() - schemaStartedAt - timing.databaseMs); } else { const databaseStartedAt = Date.now(); const database = await db.testConnection(); timing.databaseMs = Date.now() - databaseStartedAt; runtimeReadiness.database = "ok"; console.log(`[KTC] Database connected; SSL=${database.ssl}`); const schemaStartedAt = Date.now(); schema = await assertDatabaseSchemaReady(); timing.schemaMs = Date.now() - schemaStartedAt; } runtimeReadiness.databaseLatencyMs = timing.databaseMs; runtimeReadiness.database = "ok"; const diagnostics = toSafeSchemaDiagnostics(schema); runtimeReadiness.schemaReady = true; runtimeReadiness.schemaStatus = diagnostics.status; runtimeReadiness.schemaContractVersion = diagnostics.contractVersion; runtimeReadiness.missingTables = []; runtimeReadiness.missingColumns = []; runtimeReadiness.errorCode = null; runtimeReadiness.errorMessage = null; console.log(`Database schema READY: ${schema.expectedLatest?.filename || "none"}`); const excelStartedAt = Date.now(); await excelExportJobQueue.initialize(); if (process.env.KTC_ENVIRONMENT === "test" && process.env.KTC_TEST_SEED_ENABLED === "true") { const seedStatus = await require("./services/testSeedStartup").initializeTestSeed(db.promise(), process.env); console.log(JSON.stringify({ type: "test_seed_startup", status: seedStatus.status, reason: seedStatus.reason || null })); } runtimeReadiness.ready = true; runtimeStartupRetryAt = 0; timing.excelMs = Date.now() - excelStartedAt; if (isCloudflareWorker && process.env.KTC_ENVIRONMENT === "test") console.log(JSON.stringify({ type: "test_startup_timing", ...timing, totalMs: Date.now() - invocationStartedAt })); runtimeReadiness.readyAt = Date.now(); runtimeReadiness.initializing = false; if (startupFailureTimer) { clearTimeout(startupFailureTimer); startupFailureTimer = null; } console.log(`[KTC] runtime READY in ${runtimeReadiness.readyAt - runtimeReadiness.startedAt}ms`); // Workers are request-scoped isolates, not persistent Node servers. Avoid
    // speculative master-data reads and repeating maintenance scans per startup.
    // Controllers already populate their versioned caches on demand.
    if (!isCloudflareWorker) { startDatabaseKeepAlive(); void warmFrequentlyUsedMasterData(); void logProductionIndexAudit(db); startProductionIndexAuditScheduler(db); } } catch (error) { const safeDetails = error?.details || {}; runtimeReadiness.ready = false; runtimeReadiness.initializing = false; runtimeReadiness.database = error?.schemaStatus === "DATABASE_UNAVAILABLE" ? "unavailable" : runtimeReadiness.database; runtimeReadiness.schemaStatus = error?.schemaStatus || "STARTUP_FAILED"; runtimeReadiness.schemaContractVersion = safeDetails.contractVersion || 26; runtimeReadiness.errorCode = error?.code || "DATABASE_STARTUP_FAILED"; runtimeReadiness.errorMessage = error?.message || "Runtime initialization failed"; runtimeReadiness.missingTables = Array.isArray(safeDetails.missingTables) ? safeDetails.missingTables : []; runtimeReadiness.missingColumns = Array.isArray(safeDetails.missingColumns) ? safeDetails.missingColumns : []; console.error(JSON.stringify({ type: "startup_not_ready", code: runtimeReadiness.errorCode, schemaStatus: runtimeReadiness.schemaStatus, schemaContractVersion: runtimeReadiness.schemaContractVersion, missingTables: runtimeReadiness.missingTables, missingColumns: runtimeReadiness.missingColumns, message: runtimeReadiness.errorMessage })); if (isCloudflareWorker) { runtimeStartupRetryAt = Date.now() + 5000; } else if (!startupFailureTimer) { const exitDelayMs = Math.max(5000, Number(process.env.STARTUP_FAILURE_EXIT_MS || 20000)); startupFailureTimer = setTimeout(() => { console.error(`[KTC] runtime still not ready after startup failure; exiting in ${exitDelayMs}ms policy`); process.exit(1); }, exitDelayMs); startupFailureTimer.unref?.(); } } }
async function start() { if (!isCloudflareWorker) { try { validateEnvironment(process.env, { production: isProduction }); } catch (error) { console.error(JSON.stringify({ type: "startup_environment_invalid", code: error?.code || "ENVIRONMENT_INVALID", message: error?.message })); process.exitCode = 1; return null; } } else { console.log("[KTC] Cloudflare Worker mode: skipping Node-only environment validation"); }
  server = app.listen(PORT, "0.0.0.0", () => { const version = require("./config/version"); console.log(`[KTC] Server running; port=${PORT}`); console.log(`[KTC] backendVersion=${version.backendVersion} commitSha=${version.commitSha} apiVersion=${version.apiVersion} schemaVersion=${version.schemaVersion}`); void initializeRuntime(); });
  server.requestTimeout = Math.max(30000, Number(process.env.HTTP_REQUEST_TIMEOUT_MS || 120000)); server.headersTimeout = Math.max(15000, Number(process.env.HTTP_HEADERS_TIMEOUT_MS || 30000)); server.keepAliveTimeout = Math.max(5000, Number(process.env.HTTP_KEEPALIVE_TIMEOUT_MS || 10000)); return server; }
async function shutdown(signal) { console.log(`${signal} received; shutting down`); if (databaseKeepAliveTimer) clearInterval(databaseKeepAliveTimer); if (server) await Promise.race([new Promise(resolve => server.close(resolve)), new Promise(resolve => setTimeout(() => { server.closeAllConnections?.(); resolve(); }, 5000))]); }
if (!isCloudflareWorker) { const serverPromise = start(); process.once("SIGTERM", () => void shutdown("SIGTERM")); process.once("SIGINT", () => void shutdown("SIGINT")); }
module.exports = { app, start, shutdown, initializeRuntime, runtimeReadiness };