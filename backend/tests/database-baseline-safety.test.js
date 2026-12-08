'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const backend = path.join(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(backend, relative), 'utf8');

function tableNames(sql) {
  return [...sql.matchAll(/CREATE\\s+TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?\\s+`?([A-Za-z0-9_]+)`?\\s*\\(/gi)]
    .map((match) => match[1].toLowerCase());
}

test('standalone baseline has exactly the same 50 table definitions as canonical SQL', () => {
  const canonical = read('database/KTC_FULL_DATABASE_CANONICAL_20260817.sql');
  const baseline = read('database/KTC_DATABASE_BASELINE_FINAL.sql');
  const canonicalTables = tableNames(canonical).sort();
  const baselineTables = tableNames(baseline).sort();

  assert.equal(canonicalTables.length, 50);
  assert.equal(new Set(canonicalTables).size, 50);
  assert.deepEqual(baselineTables, canonicalTables);
});

test('standalone baseline never creates, selects, drops, truncates or deletes a database/table', () => {
  const baseline = read('database/KTC_DATABASE_BASELINE_FINAL.sql');
  assert.doesNotMatch(baseline, /^\\s*(?:DROP\\s+DATABASE|CREATE\\s+DATABASE|USE\\s+|DROP\\s+TABLE|DELETE\\s+|TRUNCATE\\s+)/im);
  assert.match(baseline, /SELECT DATABASE\\(\\) AS target_database_before_run/i);
  assert.match(baseline, /CREATE TABLE production_reports_temp/i);
});

test('baseline does not seed default users, workers, assignments or production reports', () => {
  const baseline = read('database/KTC_DATABASE_BASELINE_FINAL.sql');
  for (const table of ['users', 'workers', 'worker_processes', 'manager_processes', 'product_aliases']) {
    assert.doesNotMatch(baseline, new RegExp('INSERT\\\\s+(?:IGNORE\\\\s+)?INTO\\\\s+' + table + '\\b', 'i'));
  }
  assert.doesNotMatch(baseline, /INSERT\\s+(?:IGNORE\\s+)?INTO\\s+production_reports(?:_temp)?\\b/i);
  assert.doesNotMatch(baseline, /QyhDl6txQD0MlrVfYt\\/8Ie\\.yk879utP08WB\\.4FbTZiW6yLIz96jN6/);
});

test('retired Mài product codes are excluded from all three standard seed tables', () => {
  const baseline = read('database/KTC_DATABASE_BASELINE_FINAL.sql');
  for (const table of ['product_standards', 'product_machine_standards', 'product_machine_standard_variants']) {
    const start = baseline.search(new RegExp('INSERT\\\\s+INTO\\\\s+' + table + '\\b', 'i'));
    assert.notEqual(start, -1, table);
    const end = baseline.indexOf(';', start);
    const statement = baseline.slice(start, end + 1);
    assert.match(statement, /NOT IN\\s*\\(\\s*'QC8-1467'\\s*,\\s*'QC8-1470'\\s*\\)/i, table);
  }
});

test('baseline verifier is read-only and checks the retired Mài product standards', () => {
  const verifier = read('database/KTC_DATABASE_BASELINE_VERIFY.sql');
  assert.doesNotMatch(verifier, /^\\s*(?:INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE)\\b/im);
  assert.match(verifier, /retired_mai_product_standards/i);
  assert.match(verifier, /missing_client_request_unique_index/i);
});
