const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
test('AUD-01: dashboard and official exports exclude non-approved and split parents', () => {
  const dashboard = read('controllers/dashboardController.js');
  const helper = dashboard.split('\n').find(line => line.startsWith('function officialReportSql('));
  assert.ok(helper);
  for (const source of [helper, read('services/processExcelExportService.js'), read('services/monthlyExcelService.js')]) {
    assert.match(source, /LOWER\(TRIM\(COALESCE\([^\n]+?\.status, ''\)\)\) = 'approved'/);
    assert.match(source, /NOT EXISTS \(SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE\(JSON_EXTRACT\(split_child.extra_data, '\$\.split_from_report_id'\)\)/);
  }
  const queries = dashboard.split('\n').filter(line => line.includes('db.promise().query') && line.includes('FROM production_reports r') && !line.includes('const [sx3Rows]'));
  assert.ok(queries.length >= 6);
  for (const query of queries) assert.ok(query.includes('${officialReportSql("r")}'), query.slice(0, 150));
  for (const query of dashboard.split('\n').filter(line => line.includes('FROM production_reports plan_report'))) assert.ok(query.includes('${officialReportSql("plan_report")}'));
});
