const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = p => fs.readFileSync(path.resolve(__dirname, '../src', p), 'utf8');

test('phase 4 worker history supports recoverable error and filter-empty states', () => {
  const s = read('pages/worker/ProductionHistory.tsx');
  assert.match(s, /Thử tải lại/);
  assert.match(s, /role="alert"/);
  assert.match(s, /Không tìm thấy báo cáo phù hợp/);
  assert.match(s, /Chưa có báo cáo nào/);
});
test('phase 4 worker entry focuses validation and handles offline submission', () => {
  const s = read('pages/worker/ProcessPage.tsx');
  const workflow = read('pages/worker/processSubmitWorkflow.ts');
  assert.match(s, /createProcessSubmitWorkflow\(/);
  assert.match(workflow, /focusValidationTarget\(validationMessage\)/);
  const focus = read('pages/worker/processValidationFocus.ts');
  assert.match(s, /focusProcessValidationTarget/);
  assert.match(focus, /selector = usesMultiMachineLines \? "\.machine-quantity-ng input" : "#ttNg"/);
  assert.match(workflow, /queueRemainingMachineReports\(payloads\)/);
  assert.match(read('pages/worker/processMachineReportQueue.ts'), /enqueueOfflineReports\(reports\)/);
});
test('phase 4 manager detail ignores obsolete requests', () => {
  const s = read('pages/manager/Reports.tsx');
  assert.match(s, /detailRequestSeqRef/);
  assert.match(s, /if \(isCurrent\(\)\) \{\s*const validDetail = full && Number\(full\.id\) === Number\(report\.id\);\s*setDetail\(validDetail \? full : report\)/);
});
test('phase 4 desktop Excel handles auth, concurrent actions and feedback', () => {
  const s = read('pages/manager/ApprovedReportsDesktopActions.tsx');
  assert.match(s, /syncLockRef\.current/);
  assert.match(s, /const date = selectedDate\(\)/);
  assert.match(s, /syncAllExcel\(token, date, "month"\)/);
  assert.match(s, /if \(!date \|\| !\/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(date\)\) throw new Error/);
  assert.match(s, /aria-busy=\{busy\}/);
  assert.match(s, /setSyncMessage\("Phiên đăng nhập đã hết hạn/);
  assert.match(s, /role="status" aria-live="polite"/);
  assert.doesNotMatch(s, /window\.alert\(/);
});
