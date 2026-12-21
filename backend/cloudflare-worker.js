import v6Template0 from "./templates/Workbook1.xlsx";
import v6Template1 from "./templates/03_MAU_KIEM_1.xlsx";
import v6Template2 from "./templates/04_MAU_KIEM_2.xlsx";
import v6Template3 from "./templates/Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx";
import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";
import { connect as connectTiDB } from "@tidbcloud/serverless";

globalThis.__KTC_PRIVATE_V6_TEMPLATES = Object.freeze({
  "Workbook1.xlsx": v6Template0,
  "03_MAU_KIEM_1.xlsx": v6Template1,
  "04_MAU_KIEM_2.xlsx": v6Template2,
  "Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx": v6Template3
});
globalThis.__KTC_CLOUDFLARE_ENV = env;
globalThis.__KTC_CLOUDFLARE_WORKER = true;
globalThis.__KTC_TIDB_CONNECT = connectTiDB;

for (const [key, value] of Object.entries(env)) {
  if (typeof value === "string") process.env[key] = value;
}

const explicitTiDbUrl = String(env.TIDB_DATABASE_URL || env.TIDB_URL || env.DATABASE_URL || env.DB_URL || "").trim();
if (explicitTiDbUrl) {
  try {
    const url = new URL(explicitTiDbUrl);
    const configuredDb = String(env.DB_NAME || env.TIDB_DATABASE || "").trim();
    const pathnameDb = decodeURIComponent(String(url.pathname || "").replace(/^\/+/, "")).trim();
    if (!pathnameDb && configuredDb) url.pathname = `/${encodeURIComponent(configuredDb)}`;
    process.env.TIDB_DATABASE_URL = url.toString();
  } catch { process.env.TIDB_DATABASE_URL = explicitTiDbUrl; }
}

const {
  resolveCloudflareDeploymentProfile,
  validateCloudflareRuntimeSecrets,
} = require("./config/cloudflareDeploymentProfile.cjs");
const deploymentProfile = resolveCloudflareDeploymentProfile(process.env);
validateCloudflareRuntimeSecrets(env);
const configuredCorsOrigins = [...deploymentProfile.allowedOrigins];
process.env.CORS_ORIGINS = configuredCorsOrigins.join(",");
process.env.PORT = process.env.PORT || "3000";
process.env.KTC_CLOUDFLARE_WORKER = "true";

const { app, initializeRuntime, runtimeReadiness } = require("./server.js");
const db = require("./config/db");\nconst { ensureTestWebSeed } = require("./services/testWebAutoSeedService.cjs");\n\nlet testSeedPromise = null;\nasync function ensureConfiguredTestSeed() {\n  if (process.env.KTC_TEST_AUTO_SEED !== "true") return;\n  if (!testSeedPromise) {\n    testSeedPromise = ensureTestWebSeed(db, process.env).then((result) => {\n      console.log("[KTC][TEST-SEED]", JSON.stringify(result));\n      return result;\n    });\n  }\n  try {\n    await testSeedPromise;\n  } catch (error) {\n    testSeedPromise = null;\n    console.error("[KTC][TEST-SEED] failed", { name: error?.name, code: error?.code, message: String(error?.message || error).slice(0, 300) });\n  }\n}

// The Worker never applies schema changes. Migrations are a manual, backed-up operator action
// (see scripts/ and the runbook); nothing in this file may start one.

const originalDbPromise = db.promise.bind(db);
db.promise = () => {
  const api = originalDbPromise();
  const originalGetConnection = api.getConnection;
  if (typeof originalGetConnection === "function") {
    api.getConnection = async (...args) => {
      const connection = await originalGetConnection(...args);
      const originalRelease = connection.release.bind(connection);
      let released = false;
      connection.release = async () => { if (released) return; released = true; try { await connection.rollback(); } catch (_) {} return originalRelease(); };
      return connection;
    };
  }
  return api;
};

app.listen(Number(process.env.PORT || 3000));
const httpHandler = httpServerHandler({ port: Number(process.env.PORT || 3000) });

function getAllowedOrigin(request) { const origin = request.headers.get("Origin"); if (!origin) return null; const allowed = new Set([...configuredCorsOrigins, "https://localhost", "capacitor://localhost"]); return allowed.has(origin) ? origin : null; }
function handleCorsPreflight(request) { if (request.method !== "OPTIONS") return null; const origin = getAllowedOrigin(request); if (!origin) return new Response(JSON.stringify({ success: false, code: "CORS_ORIGIN_DENIED", message: "Nguồn truy cập không được phép bởi CORS" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } }); const allowHeaders = ["Content-Type", "Authorization", "Idempotency-Key", "X-Cron-Secret", "X-Request-Id", "X-Frontend-Version", "Cache-Control", "Pragma"].join(", "); return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS", "Access-Control-Allow-Headers": allowHeaders, "Access-Control-Max-Age": "86400", "Vary": "Origin, Access-Control-Request-Headers", "Cache-Control": "no-store" } }); }
const CANONICAL_EVENT_DEFECTS = new Map([["KQD", "KQD"], ["VO_CAO_SU", "Vỡ cao su"], ["K_XUOC_CONG_GAY", "K xước cong gãy"], ["CAO_SU_XOAY", "Cao su xoay"], ["CAT_KHONG_DUT", "Cắt không đứt"], ["BAVIA", "Bavia"], ["CSH", "CSH"], ["PPCM", "PPCM"], ["KT_LON", "KT lớn"], ["KT_NHO", "KT nhỏ"], ["LCS", "LCS"], ["CAT_LEM", "Cắt lẹm"], ["RACH_NVL", "Rách NVL"], ["CHAN_NGAN_DAI", "Chân ngắn dài"], ["SOT_VIA", "Sót via"], ["FURE_TRUC", "Fure trục"], ["LAN_CS", "Lẫn CS"], ["BAVIA_CAT_HUT", "Bavia cắt hụt"], ["THIEU_CAO_SU", "Thiếu cao su"]]);
const EVENT_DEFECT_ALIASES = new Map([["KQD_DAP_LAI", "KQD"], ["KQD_TUOT", "KQD"], ["KQD_DL", "KQD"], ["VO_DO_LONG", "VO_CAO_SU"], ["VO_LONG", "VO_CAO_SU"], ["XUOC_DO_LONG", "K_XUOC_CONG_GAY"], ["XUOC_LONG", "K_XUOC_CONG_GAY"], ["CONG_GAY", "K_XUOC_CONG_GAY"], ["XOAY", "CAO_SU_XOAY"], ["KHONG_DUT", "CAT_KHONG_DUT"], ["BAVIA_HUT", "BAVIA"], ["CAO_SU", "LCS"], ["LOI_CAO_SU", "LCS"], ["CAT_LEM", "CAT_LEM"]]);
function normalizeEventDefect(row) { const raw = String(row.defect_code || "").trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").toUpperCase(); const code = EVENT_DEFECT_ALIASES.get(raw) || raw; const name = CANONICAL_EVENT_DEFECTS.get(code); if (!name) return null; const quantity = Math.trunc(Number(row.quantity || 0)); if (quantity <= 0) return null; return { id: Number(row.id) || undefined, defect_type_id: Number(row.defect_type_id) || undefined, defect_code: code, defect_name: name, quantity }; }
async function enrichApprovedReportMachineDefects(request, response) { const url = new URL(request.url); if (request.method !== "GET" || !/^\/api\/production\/\d+$/.test(url.pathname) || !response.ok) return response; try { const payload = await response.clone().json(); const data = payload?.data; if (!data || !Array.isArray(data.defects) || data.defects.length > 0) return response; const reportId = Number(url.pathname.split("/").pop()); const [rows] = await db.promise().query(`SELECT med.id,med.defect_type_id,med.defect_code,med.defect_name,med.quantity FROM production_report_machine_lines ml JOIN machine_production_event_defects med ON ml.machine_event_id=med.machine_event_id WHERE ml.report_id=? AND med.quantity>0 ORDER BY ml.sort_order,med.id`, [reportId]); const merged = new Map(); for (const row of rows || []) { const item = normalizeEventDefect(row); if (!item) continue; const key = item.defect_code; const existing = merged.get(key); if (existing) existing.quantity += item.quantity; else merged.set(key, item); } if (!merged.size) return response; data.defects = [...merged.values()]; const headers = new Headers(response.headers); headers.set("Cache-Control", "no-store"); return new Response(JSON.stringify(payload), { status: response.status, statusText: response.statusText, headers }); } catch (error) { console.error("[KTC] approved report machine NG enrichment failed", error); return response; } }

// Local admission control: isolate-level only, not a distributed quota.
// Reject excess expensive reads before any DB work, leaving writes and health
// checks outside this gate. Never wait on another request's I/O in Workers.
const configuredHeavyReadLimit = Number(process.env.KTC_HEAVY_READ_CONCURRENCY || 12);
const heavyReadLimit = Number.isSafeInteger(configuredHeavyReadLimit) && configuredHeavyReadLimit > 0
  ? Math.min(100, configuredHeavyReadLimit) : 12;
let activeHeavyReads = 0;
function isHeavyRead(request, pathname) {
  if (request.method !== "GET") return false;
  return /^\/api\/(?:dashboard\/summary|production\/?|reports\/export-excel(?:\/.*)?)$/.test(pathname);
}
function heavyReadBusy(request) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Retry-After": "3",
    "Vary": "Origin",
  });
  const origin = getAllowedOrigin(request);
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Access-Control-Expose-Headers", "Retry-After");
  }
  return new Response(JSON.stringify({
    success: false, code: "HEAVY_READ_BUSY",
    message: "Hệ thống đang xử lý nhiều báo cáo. Vui lòng thử lại sau."
  }), { status: 503, headers });
}

const wrappedServer = { async fetch(request, envArg, ctx) {
  const preflight = handleCorsPreflight(request); if (preflight) return preflight;
  // Reject disallowed browser origins before executing any state-changing handler.
  if (request.headers.has("Origin") && !getAllowedOrigin(request)) {
    return new Response(JSON.stringify({ success: false, code: "CORS_ORIGIN_DENIED", message: "Nguồn truy cập không được phép bởi CORS" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Vary": "Origin" } });
  }
  const pathname = new URL(request.url).pathname;\n  await ensureConfiguredTestSeed();
  if (pathname === "/api/health" || pathname === "/api/health/ready") {
    if (!runtimeReadiness.ready) await initializeRuntime();
  }
  const heavy = isHeavyRead(request, pathname);
  if (heavy && activeHeavyReads >= heavyReadLimit) return heavyReadBusy(request);
  if (heavy) activeHeavyReads += 1;
  try {
    const response = await httpHandler.fetch(request, envArg, ctx);
    return await enrichApprovedReportMachineDefects(request, response);
  } finally {
    if (heavy) activeHeavyReads -= 1;
  }
} };

export default wrappedServer;
