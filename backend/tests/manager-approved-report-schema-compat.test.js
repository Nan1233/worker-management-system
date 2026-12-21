'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('approved reports SQL derives tt_dinh_muc without missing parent DB column', () => {
  const source = fs.readFileSync(path.join(__dirname, '../controllers/managerApprovedReportsController.js'), 'utf8');
  assert.doesNotMatch(source, /pr\.tt_dinh_muc\b/, 'TEST production_reports has no tt_dinh_muc column');
  const derived = /GREATEST\(0,COALESCE\(pr\.standard_output,0\)\)\*GREATEST\(0,COALESCE\(pr\.actual_time,0\)\)/g;
  assert.equal([...source.matchAll(derived)].length, 4, 'monthly summary and paginated listing must both derive worker targets');
  assert.equal([...source.matchAll(/END AS tt_dinh_muc/g)].length, 2);
  assert.match(source, /FROM production_report_machine_lines ml WHERE ml\.report_id=pr\.id/);
});
