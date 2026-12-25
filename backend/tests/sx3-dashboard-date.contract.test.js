'use strict';
// Source-only contract: dashboard date must be a DB-formatted calendar date,
// not a JS Date that can shift month when server timezone differs from TiDB.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {buildSx3MonthlySummaries}=require('../services/sx3MonthlySummary');
const controller=fs.readFileSync(path.join(__dirname,'../controllers/dashboardController.js'),'utf8');
test('SX3 dashboard reads YYYY-MM-DD from TiDB before monthly grouping',()=>{
 const sx3=controller.match(/const \\[sx3Rows\\][\\s\\S]*?payload\\.data\\.sx3_monthly_summary=buildSx3MonthlySummaries\\(sx3Rows\\)/)?.[0];
 assert.ok(sx3,'SX3 dashboard monthly caller must remain present');
 assert.match(sx3,/DATE_FORMAT\\(r\\.work_date,'\\%Y-\\%m-\\%d'\\) AS work_date/);
 assert.match(sx3,/r\\.status='approved'/);
 assert.match(sx3,/NOT EXISTS/);
});
test('SX3 monthly grouping preserves DB date at month boundary',()=>{
 const row={id:5,worker_id:11,process_id:9,process_code:'SX3',status:'approved',work_date:'2026-12-31',actual_time:1,total_time:1,deduction_time:0,standard_output:10,training_percent_snapshot:100,actual_output:10,tt_ok:10,tt_ng:0};
 assert.equal(buildSx3MonthlySummaries([row])[0].year_month,'2026-12');
});
