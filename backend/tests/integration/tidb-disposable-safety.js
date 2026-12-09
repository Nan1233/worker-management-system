'use strict';

// Fail-closed target validation for the destructive real-TiDB integration harness.
// No database creation, privilege grants, secret discovery, or fallback target is allowed.

const SKIP_REASON = 'Real TiDB integration is disabled until all disposable endpoint, TLS, allowlist, and identity settings are supplied.';

function normalizeHost(value) {
  return String(value || '').trim().toLowerCase().replace(/\\.$/, '');
}

function validateConfig(env = process.env) {
  const host = normalizeHost(env.KTC_IT_DB_HOST);
  const port = Number(env.KTC_IT_DB_PORT || 4000);
  const user = String(env.KTC_IT_DB_USER || '').trim();
  const password = String(env.KTC_IT_DB_PASSWORD || '');
  const database = String(env.KTC_IT_DB_NAME || '').trim();
  const tls = String(env.KTC_IT_DB_TLS || '').trim().toLowerCase();
  const allowedHosts = String(env.KTC_IT_ALLOWED_HOSTS || '')
    .split(',').map(normalizeHost).filter(Boolean);
  const expectedHost = normalizeHost(env.KTC_IT_EXPECTED_HOST);
  const expectedServerHostname = String(env.KTC_IT_EXPECTED_SERVER_HOSTNAME || '').trim();
  const expectedDatabase = String(env.KTC_IT_EXPECTED_DB || '').trim();

  if (!/^ktc_it_[A-Za-z0-9_]+$/.test(database)) throw new Error('KTC_IT_DB_NAME must match ktc_it_*');
  if (/^(worker-management|worker-management-test)$/i.test(database)) throw new Error('Known operational database names are forbidden');
  if (!host || host === 'localhost' || host.endsWith('.local') || /^127\\./.test(host) || /^10\\./.test(host) || /^192\\.168\\./.test(host)) {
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

  return Object.freeze({ host, port, user, password, database, expectedHost, expectedServerHostname, expectedDatabase });
}

function isConfigured(env = process.env) {
  try { validateConfig(env); return true; } catch { return false; }
}

async function verifyConnectionIdentity(connection, target) {
  // Database is selected in the connection options; verify server-side identity before any write.
  const [rows] = await connection.query(
    'SELECT DATABASE() AS database_name, @@hostname AS server_hostname, @@version AS server_version'
  );
  const identity = rows && rows[0];
  if (!identity) throw new Error('TiDB identity query returned no row');
  if (String(identity.database_name || '') !== target.expectedDatabase) throw new Error('SELECT DATABASE() identity mismatch');
  if (String(identity.server_hostname || '') !== target.expectedServerHostname) throw new Error('TiDB server hostname identity mismatch');
  if (!/tidb/i.test(String(identity.server_version || ''))) throw new Error('Connected server does not identify as TiDB');
  return Object.freeze({
    database: String(identity.database_name),
    serverHostname: String(identity.server_hostname),
    serverVersion: String(identity.server_version)
  });
}

function assertDestructiveTarget(target, identity) {
  if (!target || !identity) throw new Error('Destructive SQL blocked: target and verified identity are required');
  if (!/^ktc_it_[A-Za-z0-9_]+$/.test(target.database)
      || target.database !== target.expectedDatabase
      || target.host !== target.expectedHost
      || identity.database !== target.expectedDatabase
      || identity.serverHostname !== target.expectedServerHostname
      || !/tidb/i.test(identity.serverVersion)) {
    throw new Error('Destructive SQL blocked: disposable TiDB target identity is not verified');
  }
  return true;
}

module.exports = { SKIP_REASON, validateConfig, isConfigured, verifyConnectionIdentity, assertDestructiveTarget };
