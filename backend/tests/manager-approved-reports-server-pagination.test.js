'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('SOURCE_CONTRACT: approved manager reports are filtered and paginated on the server', () => {
  const controller = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'managerApprovedReportsController.js'), 'utf8');
  assert.match(controller, /page_size/);
  assert.match(controller, /LIMIT\s+(?:\?|\$\{pageSize\})\s+OFFSET\s+(?:\?|\$\{offset\})/);
  assert.match(controller, /COUNT\(\*\) AS total/);
  assert.match(controller, /date_from/);
  assert.match(controller, /process_id/);
  assert.match(controller, /process_name/);
  assert.match(controller, /LIKE \?/);
  assert.match(controller, /getActorProcessScope/);
});

test('SOURCE_CONTRACT: legacy full-table production route is no longer used for manager listing', () => {
  const routes = fs.readFileSync(path.join(__dirname, '..', 'routes', 'productionRoutes.js'), 'utf8');
  assert.match(routes, /managerApprovedReportsController\.getApprovedReports/);
  assert.doesNotMatch(routes, /router\.get\("\/"[^\n]*getAllReports/);
});

test('SOURCE_CONTRACT: monthly MAI DO summary uses scoped approved saved worker fields', () => {
  const controller = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'managerApprovedReportsController.js'), 'utf8');
  assert.match(controller, /const \{ buildMaiDoMonthlySummaries \} = require\('\.\.\/services\/maiDoMonthlySummary'\)/);
  assert.match(controller, /pr\.actual_time AS sx3_saved_actual_time/);
  assert.match(controller, /pr\.standard_output AS sx3_saved_standard_output/);
  assert.match(controller, /const savedRows = rows\.map\(row => \(\{ \.\.\.row, actual_time: row\.sx3_saved_actual_time, standard_output: row\.sx3_saved_standard_output \}\)\)/);
  assert.match(controller, /const maiDoSummaries = buildMaiDoMonthlySummaries\(savedRows\)/);
  assert.match(controller, /mai_do_monthly_summary: maiDoSummaries/);
  assert.match(controller, /for \(const summary of maiDoSummaries\)/);
  assert.match(controller, /const hours = summary\.actual_time/);
  assert.match(controller, /total\.weighted \+= percent \* hours/);
  assert.match(controller, /percent: total\.incomplete \|\| total\.hours <= 0 \? null : total\.weighted \/ total\.hours/);
  assert.match(controller, /total\.incomplete = true/);
  assert.match(controller, /incomplete: Boolean\(total\.incomplete\)/);
  assert.match(controller, /common_process_monthly_summary: buildSx3MonthlySummaries\(savedRows\)/);
  const monthly = controller.slice(controller.indexOf("if (String(req.query?.monthly_worker_summary"), controller.indexOf("const [countRows]"));
  assert.match(monthly, /WHERE \$\{whereSql\}/);
  assert.match(monthly, /30 \* 86400000/);
  assert.match(controller, /params\.push\(\.\.\.scoped\.params\)/);
});
