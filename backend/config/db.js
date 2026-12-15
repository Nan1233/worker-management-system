const mysql = require("mysql2");
const dotenv = require("dotenv");
const { databaseErrorLogFields } = require("../utils/databaseErrorLogFields");

const {
  normalizeCloudflareResult,
  normalizeNotificationBackfillQuery,
  normalizeApprovedMachineEventQuery,
} = require("./cloudflareTidbCompatibility.cjs");

dotenv.config();

const isCloudflareWorker = process.env.KTC_CLOUDFLARE_WORKER === "true" || Boolean(globalThis.__KTC_CLOUDFLARE_WORKER);
const cloudflareEnv = globalThis.__KTC_CLOUDFLARE_ENV || {};
const tidbConnect = globalThis.__KTC_TIDB_CONNECT;

const requiredVariables = ["DB_HOST", "DB_USER", "DB_PASSWORD", "DB_NAME"];

function readEnv(name) {
  return String(process.env[name] ?? cloudflareEnv[name] ?? "").trim();
}

function firstEnv(...names) {
  for (const name of names) {
    const value = readEnv(name);
    if (value) return value;
  }
  return "";
}

function buildTidbDatabaseUrl() {
  const explicit = firstEnv("TIDB_DATABASE_URL", "TIDB_URL", "DATABASE_URL", "DB_URL");
  if (explicit) return explicit;

  const hostValue = firstEnv("DB_HOST", "TIDB_HOST");
  const user = firstEnv("DB_USER", "TIDB_USER");
  const password = firstEnv("DB_PASSWORD", "TIDB_PASSWORD");
  const database = firstEnv("DB_NAME", "TIDB_DATABASE");
  if (!hostValue || !user || !password || !database) return "";

  let host = hostValue;
  let port = Number.parseInt(firstEnv("DB_PORT", "TIDB_PORT") || "4000", 10);
  try {
    if (/^\[.*\](?::\d+)?$/.test(hostValue)) {
      const parsed = new URL(`mysql://${hostValue}`);
      host = parsed.hostname;
      if (parsed.port) port = Number.parseInt(parsed.port, 10);
    } else if (/^[^/:]+:\d+$/.test(hostValue)) {
      const parsed = new URL(`mysql://${hostValue}`);
      host = parsed.hostname;
      if (parsed.port) port = Number.parseInt(parsed.port, 10);
    }
  } catch {}

  const url = new URL("mysql://localhost");
  url.hostname = host;
  url.port = Number.isFinite(port) && port > 0 ? String(port) : "4000";
  // URL setters preserve literal percent signs in userinfo. Encode credentials
  // explicitly so reserved characters (especially %) survive URL parsing and
  // the TiDB Serverless driver receives valid percent-encoding.
  url.username = encodeURIComponent(user);
  url.password = encodeURIComponent(password);
  url.pathname = `/${encodeURIComponent(database)}`;
  return url.toString();
}

function getTidbDatabaseUrl() {
  return String(buildTidbDatabaseUrl()).trim();
}

const getMissingDatabaseVariables = () => {
  if (isCloudflareWorker) {
    if (typeof tidbConnect !== "function") return ["@tidbcloud/serverless"];
    if (!getTidbDatabaseUrl()) return ["TIDB_DATABASE_URL/TIDB_URL/DATABASE_URL hoặc DB_HOST + DB_USER + DB_PASSWORD + DB_NAME"];
    return [];
  }
  return requiredVariables.filter((name) => !process.env[name]);
};

function parsePositiveInteger(value, fallback, { min = 1, max = 100 } = {}) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function getErrorDetail(error) {
  if (error == null) return "Unknown database error";
  if (typeof error === "string") return error;
  const message = typeof error.message === "string" ? error.message.trim() : "";
  if (message) return message;
  // The TiDB Serverless driver can throw Response-like objects without a
  // message. Extract only diagnostic fields; never serialize headers/URLs
  // that could contain credentials.
  const diagnostic = {};
  for (const key of ["name", "status", "statusCode", "code", "errno", "sqlState", "cause"]) {
    const value = error[key];
    if (value == null) continue;
    diagnostic[key] = key === "cause"
      ? (typeof value === "string" ? value : {
          name: value.name || null,
          message: value.message || null,
          status: value.status ?? value.statusCode ?? null,
          code: value.code ?? null,
        })
      : value;
  }
  try {
    const serialized = JSON.stringify(diagnostic);
    if (serialized && serialized !== "{}") return serialized;
  } catch {}
  return String(error);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isRetryableRead(sql, error) {
  const statement = String(sql || "").trim().toUpperCase();
  if (!/^(SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b/.test(statement)) return false;
  if (/\b(?:FOR\s+UPDATE|FOR\s+SHARE|LOCK\s+IN\s+SHARE\s+MODE|INTO\s+(?:OUTFILE|DUMPFILE))\b/.test(statement)) return false;
  const status = Number(error?.status ?? error?.statusCode ?? error?.cause?.status ?? error?.cause?.statusCode);
  const code = String(error?.code ?? error?.cause?.code ?? "").toUpperCase();
  const message = getErrorDetail(error).toLowerCase();
  // Do not amplify explicit provider throttling, even if the error mentions a timeout.
  if (status === 429 || /too many subrequests/i.test(message)) return false;
  return [408, 425, 500, 502, 503, 504, 520, 522, 524].includes(status)
    || ["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"].includes(code)
    || /network|fetch failed|connection reset|temporarily unavailable|timeout/.test(message);
}

function sanitizeProviderDiagnostic(value) {
  return String(value ?? "")
    .slice(0, 1000)
    .replace(/mysql:\/\/[^\s"'<>]+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[REDACTED_URL]")
    .replace(/(authorization\s*[:=]\s*)(?:basic|bearer)\s+[^\s,;]+/gi, "$1[REDACTED]")
    .replace(/((?:password|passwd|token|secret)\s*[:=]\s*)[^\s,;]+/gi, "$1[REDACTED]")
    .replace(/(basic\s+)[A-Za-z0-9+/=]{12,}/gi, "$1[REDACTED]")
    .slice(0, 500);
}

function getProviderDiagnostic(error) {
  const providerDetails = error?.details && typeof error.details === "object" ? error.details : null;
  const providerCode = providerDetails?.code;
  const providerMessage = providerDetails?.message || error?.message || "";
  return {
    providerCode: typeof providerCode === "string" && /^[A-Z0-9_.-]{1,80}$/i.test(providerCode)
      ? providerCode
      : null,
    providerMessage: providerMessage ? sanitizeProviderDiagnostic(providerMessage) : null,
    providerDetailsPresent: Boolean(providerDetails),
  };
}

function wrapCloudflareError(error, sql) {
  const wrapped = new Error(`TiDB query failed: ${getErrorDetail(error)}`);
  if (error && typeof error === "object") {
    for (const key of ["code", "errno", "sqlState", "status", "statusCode"]) {
      if (error[key] != null) wrapped[key] = error[key];
    }
  }
  wrapped.cause = error;
  if (/too many subrequests/i.test(getErrorDetail(error))) wrapped.isSubrequestLimit = true;
  wrapped.details = {
    ...databaseErrorLogFields(error),
    ...getProviderDiagnostic(error),
    operation: String(sql || "").trim().match(/^(SELECT|SHOW|DESCRIBE|DESC|EXPLAIN|INSERT|UPDATE|DELETE|BEGIN|COMMIT|ROLLBACK)\b/i)?.[1]?.toUpperCase() ?? null,
    subrequestLimit: Boolean(wrapped.isSubrequestLimit),
  };
  if (isCloudflareWorker) console.error("[KTC][DB] TiDB query failed", JSON.stringify(wrapped.details));
  return wrapped;
}

function splitQueryArgs(args) {
  const values = [...args];
  const callback = typeof values.at(-1) === "function" ? values.pop() : null;
  let sql = values[0];
  let params = values[1];
  if (sql && typeof sql === "object") {
    params = sql.values ?? sql.params ?? params;
    sql = sql.sql;
  }
  return { sql: String(sql ?? ""), params: Array.isArray(params) ? params : params == null ? [] : [params], callback };
}

function createCloudflareConnection() {
  if (typeof tidbConnect !== "function") throw new Error("TiDB Serverless Driver chưa được khởi tạo trong Cloudflare Worker");
  const databaseUrl = getTidbDatabaseUrl();
  if (!databaseUrl) throw new Error("Cloudflare Worker thiếu cấu hình TiDB: cần TIDB_DATABASE_URL/TIDB_URL/DATABASE_URL hoặc DB_HOST, DB_USER, DB_PASSWORD, DB_NAME");
  let parsedUrl;
  try {
    parsedUrl = new URL(databaseUrl);
  } catch (error) {
    throw new Error("TIDB_DATABASE_URL không hợp lệ");
  }
  if (!parsedUrl.pathname || parsedUrl.pathname === "/") {
    const database = firstEnv("DB_NAME", "TIDB_DATABASE");
    if (database) parsedUrl.pathname = "/" + encodeURIComponent(database);
  }
  if (parsedUrl.protocol !== "mysql:" || !parsedUrl.hostname || !parsedUrl.username || !parsedUrl.password || !parsedUrl.pathname || parsedUrl.pathname === "/") {
    throw Object.assign(new Error("Cấu hình kết nối TiDB thiếu hoặc không hợp lệ"), { code: "TIDB_CONFIG_INVALID" });
  }
  parsedUrl.searchParams.set("sslMode", "verify_identity");
  const conn = tidbConnect({ url: parsedUrl.toString() });
  let identityCheck;
  function verifyIdentity() {
    const environment=firstEnv('KTC_ENVIRONMENT');
    if(!['test','production'].includes(environment))return Promise.resolve();
    const expected=environment==='test'?'worker_management_test':'worker_management';
    if(!identityCheck)identityCheck=Promise.resolve().then(async()=>{
      const result=await conn.execute('SELECT DATABASE() AS database_name',[],{fullResult:true});
      if(result?.rows?.[0]?.database_name!==expected)throw Object.assign(new Error('Database deployment identity mismatch'),{code:'KTC_DB_IDENTITY_MISMATCH'});
    });
    return identityCheck;
  }
  let transaction = null;
  let commitOutcomeUnknown = false;
  let closed = false;
  let closePromise = null;
  let queryQueue = Promise.resolve();

  async function executeRaw(sql, params = []) {
    if (closed) throw new Error("Database connection đã được đóng");
    try {
      await verifyIdentity();
      const control = String(sql || "").trim().replace(/;\s*$/, "").toUpperCase();
      if (["START TRANSACTION", "BEGIN", "COMMIT", "ROLLBACK"].includes(control)) {
        return { rowsAffected: 0, lastInsertId: 0 };
      }
      const notificationNormalized = normalizeNotificationBackfillQuery(sql, params);
      const normalized = normalizeApprovedMachineEventQuery(notificationNormalized.sql, notificationNormalized.params);
      const client = transaction || conn;
      // Replay only idempotent reads after transient TiDB/HTTP failures.
      // Writes and transaction statements are never blindly retried.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          return await client.execute(normalized.sql, normalized.params, { fullResult: true });
        } catch (error) {
          if (attempt >= 2 || transaction || !isRetryableRead(sql, error)) throw error;
          console.warn("[KTC][DB] retrying transient TiDB read", JSON.stringify({
            attempt: attempt + 1,
            ...databaseErrorLogFields(error),
          }));
          // Exponential backoff with jitter avoids synchronized retry bursts.
          const baseDelay = 150 * (2 ** attempt);
          await sleep(baseDelay + Math.floor(Math.random() * baseDelay));
        }
      }
    } catch (error) {
      throw wrapCloudflareError(error, sql);
    }
  }

  async function queryPromise(sql, params) {
    if (closed || closePromise || commitOutcomeUnknown) throw new Error("Database connection không còn an toàn để truy vấn");
    if (!sql) throw new Error("SQL query rỗng");
    const run = () => executeRaw(sql, params);
    const current = queryQueue.then(run, run);
    queryQueue = current.catch(() => {});
    return normalizeCloudflareResult(await current, sql);
  }

  const connection = {
    query(...args) {
      const { sql, params, callback } = splitQueryArgs(args);
      const promise = queryPromise(sql, params);
      if (callback) { promise.then(([rows, fields]) => callback(null, rows, fields), callback); return undefined; }
      return promise;
    },
    execute(...args) {
      const { sql, params, callback } = splitQueryArgs(args);
      const promise = queryPromise(sql, params);
      if (callback) { promise.then(([rows, fields]) => callback(null, rows, fields), callback); return undefined; }
      return promise;
    },
    // The HTTP driver applies the isolation level only on BEGIN (TiDB-Isolation-Level header).
    supportsBeginIsolation: true,
    async beginTransaction(optionsOrCallback, maybeCallback) {
      const callback = typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback;
      const options = optionsOrCallback && typeof optionsOrCallback === "object" ? optionsOrCallback : null;
      const isolation = options?.isolation === "READ COMMITTED" || options?.isolation === "REPEATABLE READ" ? options.isolation : null;
      const promise = (async () => { if (closed || closePromise || commitOutcomeUnknown) throw new Error("Database connection không còn an toàn để mở transaction"); if (transaction) throw new Error("Transaction đã được mở trên connection này"); try { await verifyIdentity(); transaction = await conn.begin(isolation ? { isolation } : undefined); } catch (error) { throw wrapCloudflareError(error, "BEGIN"); } })();
      if (typeof callback === "function") { promise.then(() => callback(null), callback); return undefined; }
      return promise;
    },
    async commit(callback) {
      const promise = (async () => {
        if (commitOutcomeUnknown) throw Object.assign(new Error("COMMIT outcome is unknown"), { commitOutcomeUnknown: true });
        if (!transaction) throw new Error("Không có transaction đang mở");
        const current = transaction;
        try {
          await current.commit();
          if (transaction === current) transaction = null;
        } catch (error) {
          // Keep the handle so the caller/release path can attempt rollback after a failed COMMIT.
          commitOutcomeUnknown = true;
          const wrapped = wrapCloudflareError(error, "COMMIT");
          wrapped.commitOutcomeUnknown = true;
          throw wrapped;
        }
      })();
      if (typeof callback === "function") { promise.then(() => callback(null), callback); return undefined; }
      return promise;
    },
    async rollback(callback) {
      const promise = (async () => {
        if (!transaction) return;
        const current = transaction;
        try {
          await current.rollback();
        } catch (error) {
          throw wrapCloudflareError(error, "ROLLBACK");
        } finally {
          // A failed HTTP rollback must not be replayed again during release().
          // The transaction outcome is already unknown at this point; discard
          // the local handle and surface the original rollback error to the caller.
          if (transaction === current) transaction = null;
        }
      })();
      if (typeof callback === "function") { promise.then(() => callback(null), callback); return undefined; }
      return promise;
    },
    async release() {
      if (!closePromise) {
        closePromise = (async () => {
          await queryQueue;
          closed = true;
          if (transaction) {
            const current = transaction;
            try { await current.rollback(); }
            catch (error) { console.error("[KTC][DB] rollback during connection release failed", databaseErrorLogFields(error)); }
            finally { if (transaction === current) transaction = null; }
          }
        })();
      }
      return closePromise;
    },
    // HTTP connections are request-local, never returned to a reusable pool.
    // Expose the same discard contract as mysql2 for uncertain transactions.
    destroy() {
      return connection.release();
    },
    async end() {
      return connection.release();
    },
  };
  return connection;
}

if (isCloudflareWorker) {
  const cloudflareDb = {
    promise() {
      return {
        query: (...args) => {
          const { sql, params } = splitQueryArgs(args);
          return Promise.resolve().then(() => createCloudflareConnection()).then((connection) => connection.query(sql, params).finally(() => connection.release()));
        },
        execute: (...args) => {
          const { sql, params } = splitQueryArgs(args);
          return Promise.resolve().then(() => createCloudflareConnection()).then((connection) => connection.execute(sql, params).finally(() => connection.release()));
        },
        getConnection: async () => createCloudflareConnection(),
        end: async () => {},
      };
    },
    query(...args) {
      const { callback } = splitQueryArgs(args);
      const promise = this.promise().query(...args);
      if (callback) { promise.then(([rows, fields]) => callback(null, rows, fields), callback); return undefined; }
      return promise;
    },
    execute(...args) {
      const { callback } = splitQueryArgs(args);
      const promise = this.promise().execute(...args);
      if (callback) { promise.then(([rows, fields]) => callback(null, rows, fields), callback); return undefined; }
      return promise;
    },
    getConnection(callback) {
      const promise = Promise.resolve().then(() => createCloudflareConnection());
      if (typeof callback === "function") { promise.then((connection) => callback(null, connection), callback); return undefined; }
      return promise;
    },
    async testConnection() {
      const missing = getMissingDatabaseVariables();
      if (missing.length) throw new Error(`Thiếu biến môi trường database: ${missing.join(", ")}`);
      const connection = createCloudflareConnection();
      try {
        await connection.query("SELECT 1 AS ok");
        let host = null;
        try { host = new URL(getTidbDatabaseUrl()).hostname; } catch {}
        return { ssl: true, host, port: Number(firstEnv("DB_PORT", "TIDB_PORT") || 4000) };
      } finally { await connection.release(); }
    },
    closePool: async () => {},
    getMissingDatabaseVariables,
  };
  module.exports = cloudflareDb;
} else {
  const dbPort = parsePositiveInteger(process.env.DB_PORT, 4000, { max: 65535 });
  const useSsl = ["true", "1", "yes"].includes(String(process.env.DB_SSL ?? process.env.MYSQL_SSL ?? "true").toLowerCase());
  const sslCa = String(process.env.DB_SSL_CA || "").trim().replace(/\\\\n/g, "\n");
  const ssl = useSsl ? { minVersion: "TLSv1.2", rejectUnauthorized: true, ...(sslCa ? { ca: sslCa } : {}) } : undefined;
  const pool = mysql.createPool({
    host: process.env.DB_HOST, port: dbPort, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, ssl, waitForConnections: true,
    connectionLimit: parsePositiveInteger(process.env.DB_CONNECTION_LIMIT, 6, { max: 20 }),
    maxIdle: parsePositiveInteger(process.env.DB_MAX_IDLE, 3, { max: 10 }),
    idleTimeout: parsePositiveInteger(process.env.DB_IDLE_TIMEOUT, 60_000, { max: 600_000 }),
    queueLimit: parsePositiveInteger(process.env.DB_QUEUE_LIMIT, 100, { max: 10_000 }),
    enableKeepAlive: true, keepAliveInitialDelay: parsePositiveInteger(process.env.DB_KEEP_ALIVE_DELAY, 10_000, { max: 120_000 }),
    connectTimeout: parsePositiveInteger(process.env.DB_CONNECT_TIMEOUT, 15_000, { max: 120_000 }),
    charset: "utf8mb4", decimalNumbers: true,
    // DATE columns (work_date, effective_from...) must be plain "YYYY-MM-DD" strings, exactly
    // what the TiDB serverless driver used on Cloudflare returns. As JS Date objects they
    // break the string comparisons used for historical standards ("Sat Jan 01" < "2026-10-05"
    // is false) and render as "Wed Oct 07" in messages. TIMESTAMP/DATETIME are unaffected.
    dateStrings: ["DATE"],
  });
  require('../utils/submitProfiler').instrumentPool(pool);
  let connectionCheckPromise = null;
  async function testConnection() {
    if (connectionCheckPromise) return connectionCheckPromise;
    connectionCheckPromise = (async () => {
      const missing = getMissingDatabaseVariables();
      if (missing.length) throw new Error(`Thiếu biến môi trường database: ${missing.join(", ")}`);
      const connection = await pool.promise().getConnection();
      try { await connection.query("SELECT 1 AS ok"); return { ssl: useSsl, host: process.env.DB_HOST, port: dbPort }; }
      finally { connection.release(); }
    })();
    try { return await connectionCheckPromise; } finally { connectionCheckPromise = null; }
  }
  async function closePool() { await pool.promise().end(); }
  module.exports = pool;
  module.exports.testConnection = testConnection;
  module.exports.closePool = closePool;
  module.exports.getMissingDatabaseVariables = getMissingDatabaseVariables;
}