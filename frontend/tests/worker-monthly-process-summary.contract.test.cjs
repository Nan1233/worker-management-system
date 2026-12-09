const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src/pages/manager/Workers.tsx'), 'utf8');

test('worker monthly performance displays process-scoped ratio and score summaries', () => {
  assert.match(source, /response\.data\?\.gc_monthly_summary/);
  assert.match(source, /response\.data\?\.mai_do_monthly_summary/);
  assert.match(source, /processNames: Record<string, string> = \{ GC: "GC", MAI: "Mài", DO: "Đo" \}/);
  assert.match(source, /row\.percent === null \|\| row\.percent === undefined/);
  assert.match(source, /row\.score === null \|\| row\.score === undefined/);
  assert.match(source, /processBreakdown: parts\.join\(" · "\)/);
});

