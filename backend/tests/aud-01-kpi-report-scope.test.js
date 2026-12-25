const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../controllers/dashboardController.js'), 'utf8');
test('AUD-01: dashboard applies canonical report scope to report aliases', () => {
  assert.match(source, /function officialReportSql\(alias\)/);
  assert.match(source, /officialReportSql\("r"\)/);
  assert.match(source, /officialReportSql\("plan_report"\)/);
  assert.match(source, /split_from_report_id/);
  assert.match(source, /approved/);
});
test('AUD-01: pending count remains separate', () => {
  assert.match(source, /production_reports_temp r WHERE r\.work_date BETWEEN \? AND \? AND r\.status IN \('pending','need_fix'\)/);
});
