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

test('standalone baseline has exactly the same 51 table definitions as canonical SQL', () => {
  const canonicalTables = tableNames(read('database/KTC_FULL_DATABASE_CANONICAL_20260817.sql')).sort();
  const baselineTables = tableNames(read('database/KTC_DATABASE_BASELINE_FINAL.sql')).sort();
  assert.equal(canonicalTables.length, 51);
  assert.equal(new Set(canonicalTables).size, 51);
  assert.deepEqual(baselineTables, canonicalTables);
  const proposalMigration = read('migrations/028_report_edit_proposals.sql').trim().replace('CREATE TABLE IF NOT EXISTS', 'CREATE TABLE');
  assert.ok(read('database/KTC_DATABASE_BASELINE_FINAL.sql').includes(proposalMigration), 'standalone baseline preserves proposal migration DDL');
});

test('baseline preflight is a separate read-only check', () => {
  const preflight = read('database/KTC_DATABASE_BASELINE_PREFLIGHT.sql');
  assert.ok(preflight.includes('SELECT DATABASE() AS target_database'));
  assert.ok(preflight.includes('existing_base_table_count'));
  for (const line of preflight.split(/\\r?\\n/)) {
    const statement = line.trim().toUpperCase();
    for (const prefix of ['INSERT ', 'UPDATE ', 'DELETE ', 'DROP ', 'ALTER ', 'TRUNCATE ', 'CREATE ', 'USE ']) {
      assert.equal(statement.startsWith(prefix), false, line);
    }
  }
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
    const filter = baseline.indexOf("NOT IN ('QC8-1467','QC8-1470')", baseline.indexOf('INSERT INTO ' + table));
    assert.notEqual(filter, -1, table);
    const start = baseline.lastIndexOf('INSERT INTO ' + table, filter);
    const end = baseline.indexOf(';', filter);
    assert.ok(start >= 0 && end > filter, table);
    assert.ok(baseline.slice(start, end + 1).includes("NOT IN ('QC8-1467','QC8-1470')"), table);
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

test('template process IDs match canonical seed order and sync scripts resolve by process_code', () => {
  const canonical = read('database/KTC_FULL_DATABASE_CANONICAL_20260817.sql');
  const seedStart = canonical.indexOf('INSERT INTO processes');
  const valuesStart = canonical.indexOf('VALUES', seedStart) + 'VALUES'.length;
  const valuesEnd = canonical.indexOf('ON DUPLICATE KEY UPDATE', valuesStart);
  assert.ok(seedStart >= 0 && valuesStart >= 0 && valuesEnd > valuesStart);
  const codes = canonical.slice(valuesStart, valuesEnd).split('\n')
    .map((line) => {
      const firstQuote = line.indexOf("'");
      const secondQuote = line.indexOf("'", firstQuote + 1);
      return firstQuote >= 0 && secondQuote > firstQuote ? line.slice(firstQuote + 1, secondQuote) : null;
    })
    .filter(Boolean);
  const expectedIds = Object.fromEntries(codes.map((code, index) => [code, index + 1]));
  const template = require('../config/ktcTemplateMasterData');
  for (const [code, config] of Object.entries(template)) {
    assert.equal(Number(config.id), expectedIds[code], 'template process ID for ' + code);
  }

  const templateSync = read('scripts/syncKtcTemplateMasterData.js');
  const maiSync = read('scripts/syncMaiMasterData.js');
  assert.ok(templateSync.includes('WHERE process_code IN'));
  assert.equal(templateSync.includes('config.id'), false);
  assert.equal(templateSync.includes('deactivate_process'), false);
  assert.ok(templateSync.includes("KTC_DB_ENV !== 'TEST'"));
  assert.ok(templateSync.includes('beginTransaction()'));
  assert.ok(templateSync.includes('rollback()'));
  assert.ok(templateSync.includes("ordinalCode('K2_NG'"));
  assert.ok(templateSync.includes("ordinalCode('MAI_NG'"));
  assert.ok(templateSync.includes("prefix === 'DEF_GC'"));
  assert.ok(maiSync.includes('WHERE process_code = ? LIMIT 2'));
  assert.equal(maiSync.includes('config.id'), false);
  assert.ok(maiSync.includes("prefix: 'MAI_NG'"));
  assert.ok(maiSync.includes("prefix: 'KTC_DED_MAI'"));
});
