'use strict';

const SKIP_REASON = 'Real TiDB integration is disabled until disposable endpoint, TLS, cluster identity, allowlist, and scoped grants are verified.';
const ALLOWED_SCHEMA_PRIVILEGES = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'INDEX']);
// Minimum schema-scoped set required by canonical DDL, migrations and fixture CRUD.
// mysql.tidb SELECT remains optional and read-only; no global admin privilege is needed.
const REQUIRED_SCHEMA_PRIVILEGES = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'INDEX']);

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
    if (/WITH GRANT OPTION/i.test(statement)) throw new Error('Database account has unsupported, global, role, or grant-option privileges');
    if (/^GRANT USAGE ON \*\.\* TO .+$/i.test(statement)) continue;
    if (/^GRANT SELECT ON \x60?mysql\x60?\.\x60?tidb\x60? TO .+$/i.test(statement)) continue;

    const match = statement.match(/^GRANT\s+(.+?)\s+ON\s+(?:\x60([^\x60]+)\x60|([A-Za-z0-9_]+))\.\*\s+TO\s+.+$/i);
    if (!match || /WITH GRANT OPTION|\bIDENTIFIED\b|\bREQUIRE\b/i.test(statement)) {
      throw new Error('Database account has unsupported, global, role, or grant-option privileges');
    }
    if ((match[2] || match[3]) !== target.database) throw new Error('Database account has privileges outside the approved disposable database');

    for (const privilege of match[1].split(',').map((value) => value.trim().toUpperCase())) {
      if (!ALLOWED_SCHEMA_PRIVILEGES.has(privilege)) throw new Error('Database account has a privilege outside the disposable test allowlist');
      granted.add(privilege);
    }
  }

  for (const privilege of REQUIRED_SCHEMA_PRIVILEGES) {
    if (!granted.has(privilege)) throw new Error('Database account is missing required minimum schema privilege: ' + privilege);
  }
  return true;
}

async function verifyConnectionIdentity(connection, target) {
  const [rows] = await connection.query('SELECT DATABASE() AS database_name, @@hostname AS server_hostname, @@version AS server_version, @@sql_mode AS sql_mode');
  const identity = rows && rows[0];
  if (!identity) throw new Error('TiDB identity query returned no row');
  if (String(identity.database_name || '') !== target.expectedDatabase) throw new Error('SELECT DATABASE() identity mismatch');
  if (String(identity.server_hostname || '') !== target.expectedServerHostname) throw new Error('TiDB server hostname identity mismatch');
  if (!/tidb/i.test(String(identity.server_version || ''))) throw new Error('Connected server does not identify as TiDB');
  if (typeof identity.sql_mode !== 'string' || /(?:^|,)\s*(?:NO_BACKSLASH_ESCAPES|ANSI_QUOTES)(?:,|$)/i.test(identity.sql_mode)) {
    throw new Error('Unsupported TiDB SQL mode for guarded SQL parser');
  }

  let clusterRows;
  try {
    [clusterRows] = await connection.query("SELECT variable_value AS cluster_id FROM mysql.tidb WHERE variable_name = 'cluster_id'");
  } catch {
    throw new Error('Independent TiDB cluster identity is unavailable; require TiDB v8.5.6+ and DBA verification');
  }
  const clusterId = String(clusterRows?.[0]?.cluster_id || '').trim();
  if (!/^[1-9]\d*$/.test(clusterId) || clusterId !== target.expectedClusterId) {
    throw new Error('TiDB cluster identity does not match the DBA-approved cluster_id');
  }

  let grantRows;
  try {
    [grantRows] = await connection.query('SHOW GRANTS FOR CURRENT_USER()');
  } catch {
    throw new Error('Database account privileges could not be independently verified');
  }
  const grantsVerified = verifyLimitedGrants(grantRows, target);
  return Object.freeze({
    database: String(identity.database_name),
    serverHostname: String(identity.server_hostname),
    serverVersion: String(identity.server_version),
    sqlMode: identity.sql_mode,
    clusterId,
    grantsVerified
  });
}

function assertDestructiveTarget(target, identity) {
  if (!target || !identity) throw new Error('Destructive SQL blocked: target and verified identity are required');
  if (!/^ktc_it_[A-Za-z0-9_]+$/.test(target.database)
      || target.database !== target.expectedDatabase
      || target.host !== target.expectedHost
      || identity.database !== target.expectedDatabase
      || identity.serverHostname !== target.expectedServerHostname
      || !/tidb/i.test(identity.serverVersion)
      || typeof identity.sqlMode !== 'string'
      || /(?:^|,)\\s*(?:NO_BACKSLASH_ESCAPES|ANSI_QUOTES)(?:,|$)/i.test(identity.sqlMode)
      || identity.clusterId !== target.expectedClusterId
      || identity.grantsVerified !== true) {
    throw new Error('Destructive SQL blocked: disposable TiDB cluster, database, or scoped grants are not verified');
  }
  return true;
}

async function verifyBeforeDestructive(connection, target, previousIdentity) {
  const currentIdentity = await verifyConnectionIdentity(connection, target);
  assertDestructiveTarget(target, currentIdentity);
  if (previousIdentity && (currentIdentity.clusterId !== previousIdentity.clusterId
      || currentIdentity.database !== previousIdentity.database
      || currentIdentity.serverHostname !== previousIdentity.serverHostname
      || currentIdentity.sqlMode !== previousIdentity.sqlMode)) {
    throw new Error('Destructive SQL blocked: TiDB identity changed during the integration run');
  }
  return currentIdentity;
}

module.exports = { SKIP_REASON, validateConfig, isConfigured, verifyLimitedGrants, verifyConnectionIdentity, verifyBeforeDestructive, assertDestructiveTarget };
