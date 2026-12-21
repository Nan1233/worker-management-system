'use strict';

const { createHmac, createHash, randomUUID, timingSafeEqual } = require('node:crypto');

const ERROR_CODES = Object.freeze({
  CONFIG: 'EXCEL_TARGET_NOT_CONFIGURED',
  MISMATCH: 'EXCEL_TARGET_ENV_MISMATCH',
  AUTH: 'EXCEL_PROXY_AUTH_FAILED',
  REPLAY: 'EXCEL_PROXY_REPLAY_REJECTED',
});
const PATHS = Object.freeze([
  '/reports/export-excel/render-proxy',
  '/reports/export-excel/process/render-proxy',
]);
const allowedPaths = new Set(PATHS);
const REPLAY_WINDOW_MS = 60000;
const fail = (code) => Object.assign(new Error(code), {
  code,
  status: code === ERROR_CODES.AUTH || code === ERROR_CODES.REPLAY ? 403 : 503,
});

function identity(env = process.env) {
  const environment = String(env.KTC_ENVIRONMENT || '').trim();
  if (!['test', 'production'].includes(environment)) throw fail(ERROR_CODES.MISMATCH);
  const database = String(env.DB_NAME || env.TIDB_DATABASE || '').trim();
  const dbUrl = String(env.TIDB_DATABASE_URL || env.TIDB_URL || env.DATABASE_URL || env.DB_URL || '').trim();
  if (dbUrl) {
    let urlDatabase;
    try { urlDatabase = decodeURIComponent(new URL(dbUrl).pathname.replace(/^\\/+/, '')).trim(); }
    catch { throw fail(ERROR_CODES.MISMATCH); }
    if (!urlDatabase || urlDatabase !== database) throw fail(ERROR_CODES.MISMATCH);
  }
  if (!database || (environment === 'test' && database !== 'worker_management_test') ||
      (environment === 'production' && database === 'worker_management_test')) {
    throw fail(ERROR_CODES.MISMATCH);
  }
  return environment;
}

function proxySecret(env = process.env) {
  const secret = String(env.KTC_EXCEL_PROXY_SHARED_SECRET || '');
  if (secret.length < 32) throw fail(ERROR_CODES.CONFIG);
  return secret;
}

function resolveTarget(env = process.env) {
  const environment = identity(env);
  if (String(env.KTC_EXCEL_PROXY_ENABLED || '').toLowerCase() !== 'true') throw fail(ERROR_CODES.CONFIG);
  const raw = String(env.KTC_RENDER_API_BASE_URL || '').trim();
  const expected = String(env.KTC_EXCEL_RENDER_ALLOWED_HOST || '').trim().toLowerCase();
  if (!raw || !expected) throw fail(ERROR_CODES.CONFIG);
  let url;
  try { url = new URL(raw); } catch { throw fail(ERROR_CODES.MISMATCH); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.pathname !== '/api' || url.port || url.hostname.toLowerCase() !== expected ||
      url.href !== url.origin + '/api') throw fail(ERROR_CODES.MISMATCH);
  if (url.hostname.toLowerCase().includes('worker-management-system-2-5jqv.onrender.com')) throw fail(ERROR_CODES.MISMATCH);
  // Exact allowlist: the hostname is an immutable reviewed deployment identity.
  const pinnedHost = environment === 'test'
    ? String(env.KTC_EXCEL_TEST_RENDER_HOST || '').trim().toLowerCase()
    : String(env.KTC_EXCEL_MAIN_RENDER_HOST || '').trim().toLowerCase();
  if (!pinnedHost || expected !== pinnedHost || url.hostname.toLowerCase() !== pinnedHost ||
      (environment === 'test' && pinnedHost === String(env.KTC_EXCEL_MAIN_RENDER_HOST || '').trim().toLowerCase())) throw fail(ERROR_CODES.MISMATCH);
  proxySecret(env);
  return url.origin + '/api';
}

function payload(method, path, body, timestamp, nonce, environment) {
  return [method, path, timestamp, nonce, environment,
    createHash('sha256').update(body).digest('hex')].join('\n');
}

function sign(method, path, body, timestamp, nonce, env = process.env) {
  if (method !== 'POST' || !allowedPaths.has(path) || !/^[a-f0-9-]{36}$/.test(nonce)) throw fail(ERROR_CODES.AUTH);
  return createHmac('sha256', proxySecret(env))
    .update(payload(method, path, body, timestamp, nonce, identity(env))).digest('hex');
}

function newNonce() { return randomUUID(); }

function verifySignature(req, path, env = process.env, now = Date.now()) {
  if (!allowedPaths.has(path) || String(req.method || '').toUpperCase() !== 'POST') throw fail(ERROR_CODES.AUTH);
  const environment = identity(env);
  const stamp = String(req.get('X-KTC-Excel-Timestamp') || '');
  const nonce = String(req.get('X-KTC-Excel-Nonce') || '');
  const supplied = String(req.get('X-KTC-Excel-Signature') || '');
  if (!/^\d{13}$/.test(stamp) || Math.abs(now - Number(stamp)) > REPLAY_WINDOW_MS ||
      !/^[a-f0-9-]{36}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(supplied)) throw fail(ERROR_CODES.AUTH);
  const expected = createHmac('sha256', proxySecret(env))
    .update(payload('POST', path, JSON.stringify(req.body || {}), stamp, nonce, environment)).digest('hex');
  if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(supplied, 'hex'))) throw fail(ERROR_CODES.AUTH);
  return { environment, nonce };
}

// Every Render instance must use the SAME atomic nonce store. Local memory and
// eventually-consistent KV cannot establish cross-instance replay protection.
// Upstash Redis REST SET NX EX is atomic. Store failures fail closed.
function replayStoreConfig(env = process.env) {
  const raw = String(env.KTC_EXCEL_REPLAY_REDIS_REST_URL || '').trim();
  const token = String(env.KTC_EXCEL_REPLAY_REDIS_REST_TOKEN || '');
  if (!raw || token.length < 32) throw fail(ERROR_CODES.CONFIG);
  let url;
  try { url = new URL(raw); } catch { throw fail(ERROR_CODES.CONFIG); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      url.search || url.hash || url.pathname !== '/' || url.origin !== raw.replace(/\/$/, '')) throw fail(ERROR_CODES.CONFIG);
  const expectedHost = String(env.KTC_EXCEL_REPLAY_REDIS_HOST || '').trim().toLowerCase();
  if (!expectedHost || url.hostname.toLowerCase() !== expectedHost || !expectedHost.endsWith('.upstash.io')) throw fail(ERROR_CODES.CONFIG);
  return { origin: url.origin, token };
}

async function claimNonce(environment, nonce, env = process.env, fetchImpl = fetch) {
  const { origin, token } = replayStoreConfig(env);
  const key = 'ktc:excel-proxy:' + environment + ':' + nonce;
  let response;
  try {
    response = await fetchImpl(origin, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(['SET', key, '1', 'NX', 'EX', '120']),
      redirect: 'manual',
      signal: AbortSignal.timeout(3000),
    });
  } catch { throw fail(ERROR_CODES.CONFIG); }
  if (!response || response.status !== 200) throw fail(ERROR_CODES.CONFIG);
  let result;
  try { result = await response.json(); } catch { throw fail(ERROR_CODES.CONFIG); }
  if (result && result.result === null) throw fail(ERROR_CODES.REPLAY);
  if (!result || result.result !== 'OK') throw fail(ERROR_CODES.CONFIG);
  return true;
}

async function verify(req, path, env = process.env, now = Date.now(), claim = claimNonce) {
  const { environment, nonce } = verifySignature(req, path, env, now);
  await claim(environment, nonce, env);
  return true;
}

module.exports = { resolveTarget, sign, verify, verifySignature, claimNonce,
  replayStoreConfig, newNonce, identity, ERROR_CODES, PATHS };
