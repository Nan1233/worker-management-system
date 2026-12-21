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
const replayCache = new Map();
const REPLAY_WINDOW_MS = 60000;
const MAX_REPLAY_ENTRIES = 10000;
const fail = (code) => Object.assign(new Error(code), {
  code,
  status: code === ERROR_CODES.AUTH || code === ERROR_CODES.REPLAY ? 403 : 503,
});

function identity(env = process.env) {
  const environment = String(env.KTC_ENVIRONMENT || '').trim();
  if (!['test', 'production'].includes(environment)) throw fail(ERROR_CODES.MISMATCH);
  const database = String(env.DB_NAME || env.TIDB_DATABASE || '').trim();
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
  // Explicit environment-specific hostname contract; no shared Render hostname.
  if (!url.hostname.toLowerCase().includes(environment === 'test' ? 'test' : 'prod')) throw fail(ERROR_CODES.MISMATCH);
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

function verify(req, path, env = process.env, now = Date.now(), cache = replayCache) {
  if (!allowedPaths.has(path) || String(req.method || 'POST').toUpperCase() !== 'POST') throw fail(ERROR_CODES.AUTH);
  const environment = identity(env);
  const stamp = String(req.get('X-KTC-Excel-Timestamp') || '');
  const nonce = String(req.get('X-KTC-Excel-Nonce') || '');
  const supplied = String(req.get('X-KTC-Excel-Signature') || '');
  if (!/^\d{13}$/.test(stamp) || Math.abs(now - Number(stamp)) > REPLAY_WINDOW_MS ||
      !/^[a-f0-9-]{36}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(supplied)) throw fail(ERROR_CODES.AUTH);
  const expected = createHmac('sha256', proxySecret(env))
    .update(payload('POST', path, JSON.stringify(req.body || {}), stamp, nonce, environment)).digest('hex');
  if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(supplied, 'hex'))) throw fail(ERROR_CODES.AUTH);
  for (const [key, expiry] of cache) if (expiry <= now) cache.delete(key);
  if (cache.size >= MAX_REPLAY_ENTRIES) throw fail(ERROR_CODES.REPLAY); // Fail closed under pressure.
  const key = environment + ':' + nonce;
  if (cache.has(key)) throw fail(ERROR_CODES.REPLAY);
  cache.set(key, now + REPLAY_WINDOW_MS * 2);
  return true;
}

module.exports = { resolveTarget, sign, verify, newNonce, identity, ERROR_CODES, PATHS };
