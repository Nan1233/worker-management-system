'use strict';

const SKIP_REASON = 'Real TiDB integration is disabled until disposable endpoint, TLS, cluster identity, allowlist, and scoped grants are verified.';
const ALLOWED_SCHEMA_PRIVILEGES = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'ALTER', 'INDEX']);
// Minimum schema-scoped set required by canonical DDL, migrations and fixture CRUD.\n// mysql.tidb SELECT remains optional and read-only; no global admin privilege is needed.\nconst REQUIRED_SCHEMA_PRIVILEGES = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'ALTER', 'INDEX']);

function normalizeHost(value) {
  return String(value || '').trim().toLowerCase().replace(/\.$/, '');
}

function validateConfig(env = process.env) {
  const host = normalizeHost(env.KTC_IT_DB_HOST);
  const port = Number(env.KTC_IT_DB_PORT || 4000);
  const user = String(env.KTC_IT_DB_USER || '').trim();
  const password = String(env.KTC_IT_DB_PASSWORD || '');
  const database = String(env.KTC_IT_DB_NAME || '').trim();
  const tls = String(env.KTC_IT_DB_TLS || '').trim().toLowerCase();
  const allowedHosts = String(env.KTC_IT_ALLOWED_HOSTS || '').split(',').map(normalizeHost).filter(Boolean);
  const expectedHost = normalizeHost(env.KTC_IT_EXPECTED_HOST);
  const expectedServerHostname = String(env.KTC_IT_EXPECTED_SERVER_HOSTNAME || '').trim();
  const expectedDatabase = String(env.KTC_IT_EXPECTED_DB || '').trim();
  const expectedClusterId = String(env.KTC_IT_EXPECTED_CLUSTER_ID || '').trim();

  if (!/^ktc_it_[A-Za-z0-9_]+$/.test(database)) throw new Error('KTC_IT_DB_NAME must match ktc_it_*');
  if (/^(worker-management|worker-management-test)$/i.test(database)) throw new Error('Known operational database names are forbidden');
  if (!host || host === 'localhost' || host.endsWith('.local') || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) {
    throw new Error('A public, explicitly approved disposable TiDB endpoint is required');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('KTC_IT_DB_PORT is invalid');
  if (!user) throw new Error('KTC_IT_DB_USER is required');
  if (!password) throw new Error('KTC_IT_DB_PASSWORD is required');
  if (tls !== 'true') throw new Error('KTC_IT_DB_TLS must be exactly true');
  if (!allowedHosts.includes(host)) throw new Error('Database host is not in KTC_IT_ALLOWED_HOSTS');
  if (!expectedHost || host !== expectedHost) throw new Error('Database endpoint does not match KTC_IT_EXPECTED_HOST');
  if (!expectedServerHostname) throw new Error('KTC_IT_EXPECTED_SERVER_HOSTNAME is required');
  if (!expectedDatabase || database !== expectedDatabase) throw new Error('Database does not match KTC_IT_EXPECTED_DB');
  if (!/^[1-9]\d*$/.test(expectedClusterId)) throw new Error('KTC_IT_EXPECTED_CLUSTER_ID must be the DBA-verified numeric TiDB cluster_id');

  return Object.freeze({ host, port, user, password, database, expectedHost, expectedServerHostname, expectedDatabase, expectedClusterId });
}

function isConfigured(env = process.env) {
  try { validateConfig(env); return true; } catch { return false; }
}

function extractGrantText(row) {
  if (!row || typeof row !== 'object') return '';
  const value = Object.values(row)[0];
  return typeof value === 'string' ? value.trim() : '';
}

function verifyLimitedGrants(rows, target) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('Database account grants could not be verified');
  const statements = rows.map(extractGrantText);
  if (statements.some((statement) => !statement)) throw new Error('Database account grants returned an unreadable result');

  const granted = new Set();
  for (const statement of statements) {
    // Accept only the exact harmless baseline grant. Suffixes such as WITH GRANT OPTION fail.
    if (/^GRANT USAGE ON \\*\\.\\* TO .+$/i.test(statement)) continue;
    // Optional cluster identity access must be exactly SELECT on mysql.tidb, never grantable.
    if (/^GRANT SELECT ON [\\x60]?mysql[\\x60]?\\.[\\x60]?tidb[\\x60]? TO .+$/i.test(statement)) continue;

    const match = statement.match(/^GRANT\\s+(.+?)\\s+ON\\s+(?:\\x60([^\\x60]+)\\x60|([A-Za-z0-9_]+))\\.\\*\\s+TO\\s+.+$/i);
    if (!match || /WITH GRANT OPTION|\\bIDENTIFIED\\b|\\bREQUIRE\\b/i.test(statement)) {
      throw new Error('Database account has unsupported, global, role, or grant-option privileges');
    }
    if ((match[2] || match[3]) !== target.database) throw new Error('Database account has privileges outside the approved disposable database');

    for (const privilege of match[1].split(',').map((value) => value.trim().toUpperCase())) {
      if (!ALLOWED_SCHEMA_PRIVILEGES.has(privilege)) throw new Error('Database account has a privilege outside the disposable test allowlist');
      granted.add(privilege);
    }
  }

  for (const privilege of REQUIRED_SCHEMA_PRIVILEGES) {
    if (!granted.has(privilege)) throw new Error(`Database account is missing required minimum schema privilege: ${privilege}`);
  }
  return true;
}

