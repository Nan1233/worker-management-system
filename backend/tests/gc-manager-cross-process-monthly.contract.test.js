'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../controllers/managerApprovedReportsController.js'),'utf8');
test('manager monthly cross-process aggregate excludes GC legacy report-hour path',()=>{
 assert.match(source,/\['MAI', 'DO', 'GC'\]\.includes\(String\(report\.process_code/);
 assert.match(source,/for \(const summary of gcWorkerSummaries\)/);
 assert.match(source,/const hours = summary\.worker_hours;[\s\S]*?const percent = summary\.percent;/);
 assert.match(source,/total\.incomplete = true;/);
 assert.ok(source.indexOf('for (const summary of gcWorkerSummaries)')>source.indexOf('for (const summary of maiDoSummaries)'));
});
const {buildGcMonthlyScoreSummaries}=require('../services/gcMonthlyScoreSummary');
test('GC independent worker group keeps unknown attendance and unknown completion separate',()=>{
 const rows=[{id:1,worker_id:20,worker_code:'TEST20',process_code:'GC',status:'approved',work_date:'2026-12-12',operation_mode:'MACHINE',actual_time:0,actual_output:0,tt_ok:0,tt_ng:0,standard_output:0,training_percent_snapshot:100,worker_participation_hours:null,worker_deduction_snapshot:null,machineLines:[]}];
 const [summary]=buildGcMonthlyScoreSummaries(rows);
 assert.equal(summary.worker_hours,null);
 assert.equal(summary.percent,null);
});
