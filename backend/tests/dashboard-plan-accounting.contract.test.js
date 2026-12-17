'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(
  path.join(__dirname, '../controllers/dashboardController.js'),
  'utf8'
);

test('dashboard aggregates machine lines per report before joining reports', () => {
  assert.match(source, /FROM production_report_machine_lines WHERE EXISTS \(SELECT 1 FROM production_reports plan_report WHERE plan_report\.id=production_report_machine_lines\.report_id[\s\S]*?GROUP BY report_id\) ml ON ml\.report_id=r\.id/);
});

test('dashboard machine plan clamps stored maximum and standard rate at zero before fallback', () => {
  assert.ok(source.includes('GREATEST(0,COALESCE(maximum_output,0))'));
  assert.ok(source.includes('GREATEST(0,COALESCE(standard_output,0))'));
  assert.ok(source.includes('machine_time_hours,0)'));
});

test('manual planned quantity applies saved training percentage snapshot', () => {
  assert.ok(source.includes('r.standard_output*r.actual_time*LEAST(100,GREATEST(0,COALESCE(r.training_percent_snapshot,100)))/100'));
});

test('machine-mode or zero-worker-time reports with valid machine lines use machine plan', () => {
  assert.ok(source.includes("UPPER(COALESCE(r.operation_mode,''))='MACHINE' OR (COALESCE(r.actual_time,0)<=0 AND COALESCE(ml.plan_line_count,0)>0)"));
});

test('CAN EP worker and process plans use stored productive hours and historical rate before machine capacity',()=>{
 const rule="WHEN (r.process_id IN (7,8,60002,60003) OR r.process_id IN (SELECT id FROM processes WHERE process_code IN ('CAN','EP'))) THEN CASE WHEN r.standard_output IS NOT NULL AND r.actual_time IS NOT NULL THEN r.standard_output*r.actual_time ELSE 0 END";
 assert.equal(source.split(rule).length-1,2);
});

test('dashboard approved report aggregates exclude soft-deleted reports',()=>{
 const queries=source.split('\n').filter(line=>line.includes('production_reports r')&&line.includes('WHERE r.work_date BETWEEN ? AND ?'));
 assert.equal(queries.length,0);
 const approved=source.split('\n').filter(line=>line.includes('production_reports r')&&line.includes("WHERE r.status='approved' AND r.work_date BETWEEN ? AND ?"));
 assert.ok(approved.length>=10);
 assert.match(source,/production_reports_temp r WHERE r.work_date BETWEEN \? AND \? AND r.status IN \('pending','need_fix'\)/);
});

test('dashboard uses the same split-parent exclusion as approved report list',()=>{
 const queries=source.split('\n').filter(line=>line.includes("WHERE r.status='approved' AND r.work_date BETWEEN ? AND ?"));
 assert.ok(queries.length>=10);
 for(const query of queries)assert.ok(query.includes("NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(r.id AS CHAR))"));
});


test('CAN EP planned minutes and eligible plan counts use saved worker time rather than machine capacity',()=>{
 assert.ok(source.includes('SUM(CASE WHEN r.process_id IN (7,8,60002,60003) THEN COALESCE(r.actual_time,0)'));
 assert.ok(source.includes('COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) THEN CASE WHEN r.standard_output>0 AND r.actual_time>0 THEN 1 END'));
});


test('worker KPI and its subquery honor the selected process',()=>{
 assert.ok(source.includes('const machineScope=getScopeSql(scopedUser,"r");'));
 assert.ok(source.includes('const machinePlanScope=getScopeSql(scopedUser,"plan_report");'));
 assert.ok(!source.includes('req.user.__dashboardProcessId=selectedProcessId'));
});
test('invalidated in-flight dashboard reads cannot repopulate cache',()=>{
 assert.ok(source.includes('const generation = dashboardSummaryCache.generation();'));
 assert.ok(source.includes('exports.clearDashboardCache = invalidateDashboardCache;'));
 assert.ok(source.includes('if (productPage===null) dashboardSummaryCache.publish(cacheKey,payload,generation)'));
 const {createDashboardSummaryCache}=require('../services/dashboardSummaryCache');
 const cache=createDashboardSummaryCache();
 const observed=cache.generation();
 assert.equal(cache.publish('existing',{value:1},observed),true);
 cache.invalidate();
 assert.equal(cache.generation(),observed+1);
 assert.equal(cache.get('existing') == null,true);
 assert.equal(cache.publish('late',{value:2},observed),false);
 assert.equal(cache.get('late') == null,true);
 assert.equal(cache.publish('fresh',{value:3},cache.generation()),true);
 assert.deepEqual(cache.get('fresh'),{value:3});
});
