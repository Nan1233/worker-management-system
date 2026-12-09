'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { splitSqlStatements } = require('./integration/sql-script-runner');
const safety = require('./integration/tidb-disposable-safety');
const harness = require('./integration/harness');

test('real TiDB harness verifies identity and TLS before destructive SQL', () => {
  const source = fs.readFileSync(path.resolve(__dirname, 'integration/harness.js'), 'utf8');
  assert.match(source, /ssl:\s*\{\s*minVersion:\s*'TLSv1\.2',\s*rejectUnauthorized:\s*true\s*\}/);
  assert.match(source, /await safety\.verifyConnectionIdentity\(connection, target\)/);
  assert.match(source, /await safety\.verifyBeforeDestructive\(connection, target, identity\)[\s\S]*?DROP TABLE IF EXISTS/);
  assert.match(source, /await safety\.verifyBeforeDestructive\(connection, target, identity\)[\s\S]*?TRUNCATE TABLE/);
  assert.match(source, /await executeGuardedSqlScript\(connection, canonical, target, identity, safety\)/);
  assert.match(source, /await executeGuardedSqlScript\(connection, fs\.readFileSync/);
  assert.doesNotMatch(source, /multipleStatements:\s*true/);
  assert.doesNotMatch(source, /connection\.query\(\s*\`CREATE DATABASE/i);
  assert.doesNotMatch(source, /connection\.query\(\s*\`DROP DATABASE/i);
});

test('canonical snapshot and migrations are parseable as individually guarded SQL statements', () => {
  const backend = path.resolve(__dirname, '..');
  const canonicalPath = path.join(backend, 'database', 'KTC_FULL_DATABASE_CANONICAL_20260817.sql');
  const canonical = fs.readFileSync(canonicalPath, 'utf8')
    .replace(/^DROP DATABASE IF EXISTS worker_management;\s*$/m, '')
    .replace(/^CREATE DATABASE worker_management CHARACTER SET utf8mb4;\s*$/m, '')
    .replace(/^USE worker_management;\s*$/m, '');
  const statements = splitSqlStatements(canonical);
  assert.ok(statements.length > 100, 'canonical snapshot should split into individual SQL statements');
  const allowed = /^(?:CREATE\s+TABLE|CREATE\s+(?:UNIQUE\s+)?INDEX|DROP\s+TABLE|INSERT\b|UPDATE\b|DELETE\b|SELECT\b)/i;
  const stripComments = (value) => value.replace(/^(?:\s|--[^\n]*(?:\n|$)|#[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/g, '').trim();
  for (const statement of statements) {
    const executable = stripComments(statement);
    if (executable) assert.match(executable, allowed, 'unsupported canonical SQL statement: ' + executable.slice(0, 100));
  }
  assert.ok(!statements.some((sql) => /^(?:DROP|CREATE|ALTER)\s+(?:DATABASE|SCHEMA)\b/i.test(sql.trim())));

  const migrationsDir = path.join(backend, 'migrations');
  const migrations = fs.readdirSync(migrationsDir)
    .filter((file) => /^\d{3}_.*\.sql$/.test(file) && Number(file.split('_')[0]) >= 26)
    .sort();
  for (const file of migrations) {
    const migrationStatements = splitSqlStatements(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
    assert.ok(migrationStatements.length > 0, file);
    for (const statement of migrationStatements) {
      const executable = stripComments(statement);
      if (executable) assert.match(executable, allowed, 'unsupported migration SQL in ' + file + ': ' + executable.slice(0, 100));
      assert.doesNotMatch(executable, /^(?:USE|CREATE\s+(?:DATABASE|SCHEMA|USER)|DROP\s+(?:DATABASE|SCHEMA|USER)|ALTER\s+(?:DATABASE|SCHEMA|USER)|GRANT|REVOKE)\b/i, file);
    }
  }
});


function disposableEnv(overrides = {}) {
  return {
    KTC_IT_DB_HOST: 'gateway.disposable.example.tidbcloud.com',
    KTC_IT_DB_USER: 'ktc_it_runner',
    KTC_IT_DB_PASSWORD: 'test-only-placeholder',
    KTC_IT_DB_NAME: 'ktc_it_ci_test',
    KTC_IT_DB_TLS: 'true',
    KTC_IT_ALLOWED_HOSTS: 'gateway.disposable.example.tidbcloud.com',
    KTC_IT_EXPECTED_HOST: 'gateway.disposable.example.tidbcloud.com',
    KTC_IT_EXPECTED_SERVER_HOSTNAME: 'tidb-node-test-fixture',
    KTC_IT_EXPECTED_DB: 'ktc_it_ci_test',
    KTC_IT_EXPECTED_CLUSTER_ID: '123456789',
    ...overrides
  };
}

test('integration target and connection use the guarded default port 4000', () => {
  const target = safety.validateConfig(disposableEnv({ KTC_IT_DB_PORT: '4000' }));
  assert.equal(target.port, 4000);
  assert.equal(harness.createConnectionOptions(target).port, 4000);
});

test('integration target and connection use the DBA-provided port', () => {
  const target = safety.validateConfig(disposableEnv({ KTC_IT_DB_PORT: '4401' }));
  assert.equal(target.port, 4401);
  assert.equal(harness.createConnectionOptions(target).port, 4401);
});

test('missing integration port resolves only through the guard default, never an app DB_PORT fallback', () => {
  const env = disposableEnv({ DB_PORT: '3306' });
  const target = safety.validateConfig(env);
  assert.equal(target.port, 4000);
  assert.equal(harness.createConnectionOptions(target).port, 4000);
  assert.equal(harness.setApplicationDbPortFromTarget(target, env), '4000');
  assert.equal(env.DB_PORT, '4000');
});

test('application DB_PORT mismatch is overwritten by the validated integration target port', () => {
  const env = disposableEnv({ KTC_IT_DB_PORT: '4407', DB_PORT: '3306' });
  const target = safety.validateConfig(env);
  assert.equal(harness.setApplicationDbPortFromTarget(target, env), '4407');
  assert.equal(env.DB_PORT, '4407');
  assert.equal(harness.createConnectionOptions(target).port, 4407);
});

test('harness refuses connection options without a validated integer target port', () => {
  assert.throws(() => harness.createConnectionOptions({ host: 'example.com' }), /validated disposable target port/);
  assert.throws(() => harness.setApplicationDbPortFromTarget({ port: 0 }, {}), /validated disposable target port/);
});
