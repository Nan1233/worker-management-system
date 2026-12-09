'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { splitSqlStatements } = require('./integration/sql-script-runner');

test('real TiDB harness verifies identity and TLS before destructive SQL', () => {
  const source = fs.readFileSync(path.resolve(__dirname, 'integration/harness.js'), 'utf8');
  assert.match(source, /ssl:\s*\{\s*minVersion:\s*'TLSv1\.2',\s*rejectUnauthorized:\s*true\s*\}/);
  assert.match(source, /await safety\.verifyConnectionIdentity\(connection, target\)/);
  assert.match(source, /safety\.assertDestructiveTarget\(target, identity\)[\s\S]*?DROP TABLE IF EXISTS/);
  assert.match(source, /safety\.assertDestructiveTarget\(target, identity\)[\s\S]*?TRUNCATE TABLE/);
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
  assert.ok(!statements.some((sql) => /^(?:DROP|CREATE|ALTER)\s+(?:DATABASE|SCHEMA)\b/i.test(sql.trim())));

  const migrationsDir = path.join(backend, 'migrations');
  const migrations = fs.readdirSync(migrationsDir)
    .filter((file) => /^\d{3}_.*\.sql$/.test(file) && Number(file.split('_')[0]) >= 26)
    .sort();
  for (const file of migrations) {
    assert.ok(splitSqlStatements(fs.readFileSync(path.join(migrationsDir, file), 'utf8')).length > 0, file);
  }
});
