'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('personnel monthly TT consumes server weighted result without treating missing percent as zero', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/pages/manager/Workers.tsx'), 'utf8');
  assert.match(source, /monthly_worker_summary: 1/);
  assert.match(source, /for \(const row of response\.data\.data\)/);
  assert.match(source, /row\.percent == null \|\| row\.percent === "" \? NaN : Number\(row\.percent\)/);
  assert.match(source, /Number\.isFinite\(percent\) && percent >= 0/);
  assert.match(source, /result\[code\] = \{ percent, hours \}/);
  assert.doesNotMatch(source, /response\.data\.mai_do_monthly_summary/);
});
