const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '../src/pages/manager', name), 'utf8');
test('approved and pending details each render one NG section using the API defect list', () => {
  const approved = read('ApprovedReports.tsx');
  const pending = read('Reports.tsx');
  for (const source of [approved, pending]) {
    assert.equal((source.match(/<h3>Chi tiết lỗi NG<\/h3>/g) || []).length, 1);
    assert.doesNotMatch(source, /<h3>Chi tiết lỗi NG (?:của người|theo máy)<\/h3>/);
    assert.match(source, /const detailDefects = .*\.defects.*filter/);
  }
  assert.doesNotMatch(approved, /detailMachineDefects|parseMachineDefects|getAllReportDefects/);
  assert.match(approved, /chưa phân loại lỗi/);
});
