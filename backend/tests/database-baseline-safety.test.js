'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const backend = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(backend, relative), 'utf8');

function tableNames(sql) {
  return sql.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('CREATE TABLE '))
    .map((line) => line.replace('CREATE TABLE IF NOT EXISTS ', '').replace('CREATE TABLE ', '').split(/[ (\x60]/)[0].toLowerCase());
}

test('standalone baseline has exactly the same 50 table definitions as canonical SQL', () => {
  const canonicalTables = tableNames(read('database/KTC_FULL_DATABASE_CANONICAL_20260817.sql')).sort();
  const baselineTables = tableNames(read('database/KTC_DATABASE_BASELINE_FINAL.sql')).sort();
  assert.equal(canonicalTables.length, 50);
  assert.equal(new Set(canonicalTables).size, 50);
  assert.deepEqual(baselineTables, canonicalTables);
});

test('standalone baseline never creates, selects, drops, truncates or deletes a database/table', () => {
  const baseline = read('database/KTC_DATABASE_BASELINE_FINAL.sql');
  const forbidden = ['DROP DATABASE', 'CREATE DATABASE', 'USE ', 'DROP TABLE', 'DELETE ', 'TRUNCATE '];
  for (const line of baseline.split(/\r?\n/)) {
    const statement = line.trim().toUpperCase();
    for (const prefix of forbidden) assert.equal(statement.startsWith(prefix), false, line);
  }
  assert.ok(baseline.includes('SELECT DATABASE() AS target_database_before_run'));
  assert.ok(baseline.includes('CREATE TABLE production_reports_temp'));
});

test('baseline does not seed default users, workers, assignments or production reports', () => {
  const baseline = read('database/KTC_DATABASE_BASELINE_FINAL.sql');
  for (const table of ['users', 'workers', 'worker_processes', 'manager_processes', 'product_aliases']) {
    assert.equal(baseline.includes('INSERT INTO ' + table), false, table);
    assert.equal(baseline.includes('INSERT IGNORE INTO ' + table), false, table);
  }
  assert.equal(baseline.includes('INSERT INTO production_reports'), false);
  assert.equal(baseline.includes('INSERT INTO production_reports_temp'), false);
  assert.equal(baseline.includes('QyhDl6txQD0MlrVfYt/8Ie.yk879utP08WB.4FbTZiW6yLIz96jN6'), false);
});

test('retired Mài product codes are excluded from all three standard seed tables', () => {
  const baseline = read('database/KTC_DATABASE_BASELINE_FINAL.sql');
  for (const table of ['product_standards', 'product_machine_standards', 'product_machine_standard_variants']) {
    const start = baseline.indexOf('INSERT INTO ' + table);
    assert.notEqual(start, -1, table);
    const end = baseline.indexOf(';', start);
    const statement = baseline.slice(start, end + 1);
    assert.ok(statement.includes("NOT IN ('QC8-1467','QC8-1470')"), table);
  }
});

test('baseline verifier is read-only and checks retired standards and required indexes', () => {
  const verifier = read('database/KTC_DATABASE_BASELINE_VERIFY.sql');
  const forbidden = ['INSERT ', 'UPDATE ', 'DELETE ', 'DROP ', 'ALTER ', 'TRUNCATE ', 'CREATE '];
  for (const line of verifier.split(/\r?\n/)) {
    const statement = line.trim().toUpperCase();
    for (const prefix of forbidden) assert.equal(statement.startsWith(prefix), false, line);
  }
  assert.ok(verifier.includes('retired_mai_product_standards'));
  assert.ok(verifier.includes('missing_client_request_unique_index'));
});
