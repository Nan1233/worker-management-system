const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const controller = fs.readFileSync(require.resolve('../controllers/managerApprovedReportsController'), 'utf8');
const service = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/services/productionService.ts'), 'utf8');
const page = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/pages/manager/ApprovedReports.tsx'), 'utf8');
test('count-only returns after scoped count and before detail query', () => {
  const count = controller.indexOf('const [countRows]');
  const fast = controller.indexOf('req.query?.count_only');
  const detail = controller.indexOf('const [dataRows]');
  assert.ok(count >= 0 && fast > count && detail > fast);
  assert.match(controller.slice(fast, detail), /include_meta/);
  assert.match(controller.slice(fast, detail), /data: \[\]/);
});
test('count-only cache keys differ from ordinary page keys', () => {
  assert.match(service, /filters\.countOnly===true\?1:0/);
  assert.match(service, /count_only:filters\.countOnly===true\?1:undefined/);
  assert.match(page, /includeMeta: false, countOnly: true/);
});

test('machine aggregation is limited to scoped page and preserves legacy formulas', () => {
  const sql = controller.slice(controller.indexOf('const [dataRows]'), controller.indexOf('// Populate'));
  assert.match(sql, /WITH selected AS/);
  assert.ok(sql.indexOf('WHERE ${whereSql}') < sql.indexOf('LIMIT ${pageSize} OFFSET ${offset}'));
  assert.match(sql, /JOIN selected ON selected.id=ml.report_id/);
  assert.match(sql, /GROUP BY ml.report_id/);
  assert.match(sql, /COALESCE\(NULLIF\(pr.total_time,0\),ml_totals.gross_hours,0\)/);
  assert.match(sql, /COALESCE\(NULLIF\(pr.actual_time,0\),ml_totals.net_hours,0\)/);
  assert.match(sql, /COALESCE\(NULLIF\(pr.deduction_time,0\),ml_totals.deduction_hours,0\)/);
  assert.match(sql, /ml_totals.target_output \/ NULLIF\(ml_totals.net_hours,0\)/);
  assert.match(sql, /LEFT JOIN ml_totals ON ml_totals.report_id=pr.id/);
  assert.doesNotMatch(sql, /EXISTS \(SELECT 1 FROM production_report_machine_lines/);
});
test('NG total is derived from the two original distinct counts', () => {
  assert.match(controller, /ng_defect_type_count: Number\(row.worker_ng_type_count \|\| 0\) \+ Number\(row.machine_ng_type_count \|\| 0\)/);
});
