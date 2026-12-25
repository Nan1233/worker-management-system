const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildDailyCountedHoursSql, queryCountedDailyHours, queryCountedDailyHoursSummary } = require('../utils/dailyCountedHours');

const flat = (sql) => sql.replace(/\s+/g, ' ');

test('GC MACHINE counts independent worker group hours and preserves unknown groups', () => {
  const sql = flat(buildDailyCountedHoursSql());
  assert.equal((sql.match(/FROM gc_worker_report_groups g/g) || []).length, 2);
  assert.equal((sql.match(/g.worker_total_hours-g.worker_deduction_hours/g) || []).length, 2);
  assert.match(sql, /COUNT\(\*\)-COUNT\(group_hours\) AS unknown_groups/);
  assert.match(sql, /BINARY CONCAT\('GC_GROUP:'/);
  assert.match(sql, /MAX\(counted_hours\) AS group_hours/);
  assert.match(sql, /pr\.status = 'approved'/);
  assert.match(sql, /pr\.status IN \('pending','need_fix'\)/);
  assert.doesNotMatch(sql, /machine_time_hours/);
});
test('unknown GC group does not erase known worker subtotal or become a complete total', async () => {
  const run = async () => [{ counted_hours: '7.5000', unknown_groups: '2' }];
  assert.deepEqual(await queryCountedDailyHoursSummary(run, {workerId: 12, workDate: '2026-11-04'}), {knownHours:7.5, unknownGroups:2, complete:false});
});
test('report being edited is excluded from the temp branch only when an id is given', async () => {
  const calls = [];
  const run = async (sql, params) => { calls.push({ sql: flat(sql), params }); return [{ counted_hours: '7.5000' }]; };
  assert.equal(await queryCountedDailyHours(run, { workerId: 12, workDate: '2026-11-04' }), 7.5);
  assert.deepEqual(calls[0].params, [12, '2026-11-04', 12, '2026-11-04']);
  assert.doesNotMatch(calls[0].sql, /pr\.id <> \?/);

  assert.equal(await queryCountedDailyHours(run, { workerId: 12, workDate: '2026-11-04', excludeTempReportId: 930001 }), 7.5);
  assert.deepEqual(calls[1].params, [12, '2026-11-04', 12, '2026-11-04', 930001]);
  assert.match(calls[1].sql, /WHERE pr\.worker_id=\? AND pr\.work_date=\? AND pr\.id <> \? AND pr\.status IN \('pending','need_fix'\)/);
  // the approved branch is never filtered by the temp id
  assert.equal((calls[1].sql.match(/pr\.id <> \?/g) || []).length, 1);
});

test('invalid worker/date return null without querying; empty result is zero hours', async () => {
  let called = 0;
  const run = async () => { called += 1; return []; };
  assert.equal(await queryCountedDailyHours(run, { workerId: 0, workDate: '2026-11-04' }), null);
  assert.equal(await queryCountedDailyHours(run, { workerId: 5, workDate: '04/11/2026' }), null);
  assert.equal(called, 0);
  assert.equal(await queryCountedDailyHours(run, { workerId: 5, workDate: '2026-11-04T10:00:00' }), 0);
  assert.equal(called, 1);
});

test('/daily-hours endpoint uses the shared query and validates the optional edited report id', () => {
  const route = fs.readFileSync(path.join(__dirname, '..', 'routes', 'productionTempRoutes.js'), 'utf8');
  const start = route.indexOf('router.get("/daily-hours"');
  const registration = route.slice(start, route.indexOf('router.get("/pending"', start));
  assert.match(registration, /getDailyHours/);
  const block = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'productionDailyHoursController.js'), 'utf8');
  const readService = fs.readFileSync(path.join(__dirname, '..', 'services', 'productionDailyHoursReadService.js'), 'utf8');
  assert.match(block, /getDailyHours\(\{ workerId, workDate, excludeTempReportId \}\)/);
  assert.match(readService, /queryCountedDailyHoursSummary\(/);
  assert.match(block, /exclude_report_id/);
  assert.match(readService, /limit_hours: 12/);
  assert.doesNotMatch(block, /SUM\(COALESCE\(actual_time/, 'must not sum parent actual_time only');
});

test('GC group joins must match shift, and only GC MACHINE may use grouped identity', () => {
  const sql = flat(buildDailyCountedHoursSql());
  assert.equal(sql.split('g.shift=pr.shift').length - 1, 2);
  assert.equal(sql.split("CASE WHEN p.process_code='GC' AND UPPER(COALESCE(pr.operation_mode,''))='MACHINE' AND JSON_TYPE").length - 1, 2);
  assert.equal((sql.match(/FROM gc_worker_report_groups g/g) || []).length, 2);
});

test('invalid GC worker deductions stay unknown instead of becoming zero hours', () => {
  const sql=flat(buildDailyCountedHoursSql());
  assert.equal(sql.split('g.worker_deduction_hours>g.worker_total_hours').length-1,2);
  assert.equal(sql.split('THEN NULL ELSE g.worker_total_hours-g.worker_deduction_hours END').length-1,2);
  assert.equal(sql.includes('GREATEST(0,g.worker_total_hours-g.worker_deduction_hours)'),false);
});
