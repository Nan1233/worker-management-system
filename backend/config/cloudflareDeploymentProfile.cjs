'use strict';

const TEST_FRONTEND_ORIGIN = 'https://ktc-fe-test.nan978971.workers.dev';
const PRODUCTION_FRONTEND_ORIGIN = 'https://ktc-frontend.nan978971.workers.dev';
const MOBILE_ORIGINS = Object.freeze(['https://localhost', 'capacitor://localhost']);

function normalizeHttpsOrigin(value, fieldName) {
  const raw = String(value || '').trim();
  let parsed;
  try { parsed = new URL(raw); } catch {
    const error = new Error(`${fieldName} must be an absolute HTTPS origin`);
    error.code = 'CLOUDFLARE_PROFILE_INVALID';
    throw error;
  }
  if (parsed.protocol !== 'https:' || parsed.origin !== raw || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    const error = new Error(`${fieldName} must be an HTTPS origin without path, query or fragment`);
    error.code = 'CLOUDFLARE_PROFILE_INVALID';
    throw error;
  }
  return parsed.origin;
}

function resolveCloudflareDeploymentProfile(env = process.env) {
  const environment = String(env.KTC_ENVIRONMENT || '').trim().toLowerCase();
  if (environment !== 'test' && environment !== 'production') {
    const error = new Error('KTC_ENVIRONMENT must be explicitly set to test or production');
    error.code = 'CLOUDFLARE_PROFILE_INVALID';
    throw error;
  }

  const expectedFrontendOrigin = environment === 'test'
    ? TEST_FRONTEND_ORIGIN
    : PRODUCTION_FRONTEND_ORIGIN;
  const frontendOrigin = normalizeHttpsOrigin(env.KTC_FRONTEND_ORIGIN, 'KTC_FRONTEND_ORIGIN');
  if (frontendOrigin !== expectedFrontendOrigin) {
    const error = new Error(`KTC_FRONTEND_ORIGIN does not match the ${environment} deployment profile`);
    error.code = 'CLOUDFLARE_PROFILE_ORIGIN_MISMATCH';
    throw error;
  }

  const extraOrigins = String(env.CORS_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => normalizeHttpsOrigin(value, 'CORS_ORIGINS'));

  const forbiddenOrigin = environment === 'test'
    ? PRODUCTION_FRONTEND_ORIGIN
    : TEST_FRONTEND_ORIGIN;
  if (extraOrigins.includes(forbiddenOrigin)) {
    const error = new Error(`CORS_ORIGINS crosses the ${environment} environment boundary`);
    error.code = 'CLOUDFLARE_PROFILE_CROSS_ENV_ORIGIN';
    throw error;
  }

  // Refuse to start a production Worker with test-mode Node behavior.
  // A matching KTC_ENVIRONMENT alone does not prove NODE_ENV is safe.
  const nodeEnvironment = String(env.NODE_ENV || '').trim().toLowerCase();
  if (nodeEnvironment !== environment) {
    const error = new Error('NODE_ENV must match KTC_ENVIRONMENT for Cloudflare Workers');
    error.code = 'CLOUDFLARE_NODE_ENV_MISMATCH';
    throw error;
  }

  // Master data must never be seeded by a production Worker, even if an
  // account-side variable drifts from the reviewed Wrangler source profile.
  const masterDataBootstrapEnabled = String(env.KTC_RUN_MASTER_DATA_BOOTSTRAP || '').trim().toLowerCase() === 'true';
  if (environment === 'production' && masterDataBootstrapEnabled) {
    const error = new Error('KTC_RUN_MASTER_DATA_BOOTSTRAP must be disabled in production');
    error.code = 'CLOUDFLARE_PRODUCTION_BOOTSTRAP_FORBIDDEN';
    throw error;
  }

  // Neither Worker may perform operator-only repair or migration actions.
  for (const field of ['KTC_RUN_MASTER_DATA_BOOTSTRAP', 'KTC_RUN_BUILD_DB_MIGRATIONS', 'KTC_RUN_KQD_REPAIR']) {
    const value = String(env[field] ?? 'false').trim().toLowerCase();
    if (value !== 'false') {
      const error = new Error(`${field} must be disabled for Cloudflare Workers`);
      error.code = 'CLOUDFLARE_UNSAFE_OPERATION_CONFIG';
      error.field = field;
      throw error;
    }
  }

  return Object.freeze({
    environment,
    frontendOrigin,
    allowedOrigins: Object.freeze([...new Set([frontendOrigin, ...extraOrigins])]),
    mobileOrigins: MOBILE_ORIGINS,
    masterDataBootstrapEnabled,
  });
}

function validateCloudflareRuntimeSecrets(env = {}) {
  const missing = [];
  const jwtSecret = String(env.JWT_SECRET || '').trim();
  if (jwtSecret.length < 32) missing.push('JWT_SECRET (at least 32 characters)');

  const databaseUrl = String(env.TIDB_DATABASE_URL || env.TIDB_URL || env.DATABASE_URL || env.DB_URL || '').trim();
  const hasSplitCredentials = ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'].every((key) => String(env[key] || '').trim());
  if (!databaseUrl && !hasSplitCredentials) {
    missing.push('TIDB_DATABASE_URL or DB_HOST + DB_USER + DB_PASSWORD + DB_NAME');
  } else if (databaseUrl) {
    try {
      const parsed = new URL(databaseUrl);
      const configuredDatabase = String(env.DB_NAME || env.TIDB_DATABASE || '').trim();
      const urlDatabase = decodeURIComponent(String(parsed.pathname || '').replace(/^\/+/, '')).trim();
      // URL accepts malformed percent escapes in userinfo. Decode both credentials
      // explicitly so the Worker fails closed before the TiDB driver receives an
      // ambiguous URL. When split bindings are also configured, require exact
      // agreement to prevent a stale URL silently overriding DB_USER/DB_PASSWORD.
      const urlUsername = decodeURIComponent(parsed.username);
      const urlPassword = decodeURIComponent(parsed.password);
      const configuredUser = String(env.DB_USER || env.TIDB_USER || '').trim();
      const configuredPassword = String(env.DB_PASSWORD || env.TIDB_PASSWORD || '').trim();
      if (parsed.protocol !== 'mysql:' || !parsed.hostname || !urlUsername || !urlPassword || (!urlDatabase && !configuredDatabase)) {
        missing.push('valid mysql:// TIDB_DATABASE_URL');
      } else if (configuredDatabase && urlDatabase && urlDatabase !== configuredDatabase) {
        missing.push('TIDB_DATABASE_URL database must match DB_NAME');
      }
      if (configuredUser && urlUsername !== configuredUser) {
        missing.push('TIDB_DATABASE_URL username must match DB_USER');
      }
      if (configuredPassword && urlPassword !== configuredPassword) {
        missing.push('TIDB_DATABASE_URL password must match DB_PASSWORD');
      }
    } catch {
      missing.push('valid TIDB_DATABASE_URL');
    }
  }

  // Validate the effective database identity using the same URL precedence
  // as the driver. Production and test must never use each other's schema.
  const environment = String(env.KTC_ENVIRONMENT || '').trim().toLowerCase();
  if (environment === 'test' || environment === 'production') {
    const expectedDatabase = environment === 'test' ? 'worker_management_test' : 'worker_management';
    const configuredDatabase = String(env.DB_NAME || env.TIDB_DATABASE || '').trim();
    let urlDatabase = '';
    if (databaseUrl) {
      try {
        urlDatabase = decodeURIComponent(String(new URL(databaseUrl).pathname || '').replace(/^\/+/, ''));
      } catch {
        // The malformed URL is rejected above; never include credentials in errors.
      }
    }
    if ((urlDatabase || configuredDatabase) !== expectedDatabase ||
        (configuredDatabase && configuredDatabase !== expectedDatabase) ||
        (urlDatabase && urlDatabase !== expectedDatabase)) {
      missing.push(environment === 'test'
        ? 'TEST Worker must use worker_management_test'
        : 'PRODUCTION Worker must use worker_management');
    }
    // Preserve the explicit TEST binding contract in addition to the URL guard.
    if (environment === 'test' && configuredDatabase !== expectedDatabase) {
      missing.push('TEST Worker must use DB_NAME=worker_management_test');
    }
    for (const key of ['DB_NAME', 'TIDB_DATABASE']) {
      if (String(env[key] || '').trim() && String(env[key]).trim() !== expectedDatabase) {
        missing.push(key + ' does not match deployment database identity');
      }
    }
  } else if (environment && environment !== 'development' && environment !== 'local') {
    missing.push('KTC_ENVIRONMENT is invalid');
  }

  const ttl = Number(env.REFRESH_TOKEN_TTL_DAYS || 90);
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > 180) missing.push('REFRESH_TOKEN_TTL_DAYS (1..180)');

  if (missing.length) {
    const error = new Error(`Cloudflare Worker runtime secrets are incomplete: ${missing.join('; ')}`);
    error.code = 'CLOUDFLARE_RUNTIME_SECRET_MISSING';
    error.missing = missing;
    throw error;
  }
  return { valid: true };
}

module.exports = {
  validateCloudflareRuntimeSecrets,
  TEST_FRONTEND_ORIGIN,
  PRODUCTION_FRONTEND_ORIGIN,
  MOBILE_ORIGINS,
  resolveCloudflareDeploymentProfile,
};
