const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.resolve(__dirname, '../src/pages/manager/ApprovedReportsDesktopActions.tsx'), 'utf8');

test('Excel export requires an explicitly selected report date instead of UTC fallback', () => {
  assert.match(source, /document\.querySelector<HTMLInputElement>\("\.approved-review-screen \.pending-date-filter input\[type='date'\]"\)\?\.value/);
  assert.match(source, /if \(!date \|\| !\/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(date\)\) throw new Error/);
  assert.equal((source.match(/const date = selectedDate\(\);/g) || []).length, 2);
  assert.doesNotMatch(source, /new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/);
});
test('desktop sync prevents concurrent clicks and displays accessible result', () => {
  assert.match(source, /syncLockRef\.current\) return/);
  assert.match(source, /syncLockRef\.current = true/);
  assert.match(source, /syncLockRef\.current = false/);
  assert.match(source, /role="status" aria-live="polite"/);
  assert.match(source, /if \(result\?\.success && !result\.skipped\) \{\s*setSyncSuccess\(true\);/);
  assert.match(source, /setSyncMessage\(result\.message \|\| `Đã cập nhật Excel tháng/);
  assert.match(source, /setSyncMessage\(describeIncompleteSync\(result,/);
});
