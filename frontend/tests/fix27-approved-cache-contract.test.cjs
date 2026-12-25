'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
test('FIX27 approved reports always request current server authorization', () => {
  const source = fs.readFileSync(path.join(__dirname,'../src/services/productionService.ts'),'utf8');
  const line = source.split('\n').find(line => line.startsWith('export const getApprovedReports='));
  assert.ok(line);
  assert.match(line, /api\.get\("\/production\//);
  assert.doesNotMatch(line, /getSessionCached/);
  assert.match(line, /signal:filters\.signal/);
  assert.match(line, /count_only:filters\.countOnly/);
  assert.match(line, /managerReportParams\(filters,true\)/);
});
