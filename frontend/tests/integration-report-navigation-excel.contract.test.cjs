'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '../src/pages/manager', name), 'utf8');
test('approved reports navigate by stable ID rather than refetched row index', () => {
  const source = read('ManagerReportWorkspaceFix.tsx');
  const approved = source.slice(source.indexOf('function installApprovedNavigationFix('));
  assert.ok(approved.includes('row.dataset.reportId'));
  assert.ok(approved.includes('window.location.pathname'));
  assert.ok(approved.includes('source=approved'));
  assert.ok(!approved.includes('getApprovedReports('));
  assert.ok(read('ApprovedReports.tsx').includes('data-report-id={r.id}'));
});
test('pending workspace preserves Main inline detail on hash routed desktop', () => {
  const source = read('ManagerReportWorkspaceFix.tsx');
  assert.ok(source.includes('window.location.pathname ==='));
  assert.ok(!source.includes('window.location.hash'));
});
test('both desktop Excel actions explicitly select a month', () => {
  const source = read('ApprovedReportsDesktopActions.tsx');
  assert.equal((source.match(/syncAllExcel\(token, date, "month"\)/g) || []).length, 2);
  assert.ok(source.includes('!result.skipped'));
  assert.ok(source.includes('result.message'));
});
