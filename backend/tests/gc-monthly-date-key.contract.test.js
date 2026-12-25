'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.resolve(__dirname,p),'utf8');
test('GC dashboard monthly query uses SQL calendar date key rather than driver Date conversion',()=>{
 const source=read('../controllers/dashboardController.js');
 assert.match(source,/SELECT r\.\*,DATE_FORMAT\(r\.work_date,'%Y-%m-%d'\) AS work_date,w\.worker_code,p\.process_code, \$\{gcMonthlyWorkerProjection\('r'\)\}/);
});
test('GC manager monthly query uses same calendar date key',()=>{
 const source=read('../controllers/managerApprovedReportsController.js');
 assert.match(source,/SELECT pr\.\*, DATE_FORMAT\(pr\.work_date,'%Y-%m-%d'\) AS work_date, w\.worker_code, p\.process_code/);
});
test('GC monthly score groups month-end calendar keys without timezone conversion',()=>{
 const {buildGcMonthlyScoreSummaries}=require('../services/gcMonthlyScoreSummary');
 const base={worker_id:42,worker_code:'SYNTHETIC',process_code:'GC',status:'approved',standard_output:100,actual_time:1,training_percent_snapshot:100,actual_output:100};
 const result=buildGcMonthlyScoreSummaries([{...base,id:1,work_date:'2026-11-30'},{...base,id:2,work_date:'2026-12-01'}]);
 assert.deepEqual(result.map(x=>x.year_month),['2026-11','2026-12']);
});
