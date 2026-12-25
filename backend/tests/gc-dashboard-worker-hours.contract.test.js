'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('dashboard counts official GC worker group once and keeps unknown attendance nullable',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../controllers/dashboardController.js'),'utf8');
 assert.match(source,/SELECT MIN\(gr\.id\)/);
 assert.match(source,/officialReportSql\("gr"\)/);
 assert.match(source,/g\.worker_id IS NULL OR g\.worker_total_hours IS NULL/);
 assert.equal((source.match(/\$\{gcWorkerHoursAggregateSql\(\)\} AS (?:actual_worker_hours|worker_hours)/g)||[]).length,2);
 assert.match(source,/actual_worker_hours:nullableNumber\(/);
 assert.match(source,/worker_hours:nullableNumber\(/);
 assert.doesNotMatch(source,/THEN COALESCE\((?:x|ml)\.worker_hours,0\)/);
});

test('physical GC Dashboard machine totals and planned minutes keep inconsistent event deductions unknown',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../controllers/dashboardController.js'),'utf8');
 assert.doesNotMatch(source,/GREATEST\(0,e\.machine_time_hours-e\.physical_deduction_hours\)/);
 assert.ok(source.includes('e.physical_deduction_hours>e.machine_time_hours'));
 assert.ok(source.includes('THEN NULL ELSE e.machine_time_hours-e.physical_deduction_hours END'));
 assert.ok(source.includes('COUNT(*)>COUNT('));
});
