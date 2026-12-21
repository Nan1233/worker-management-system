'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildSx3MonthlySummaries:build}=require('../services/sx3MonthlySummary');
const row={id:1,worker_id:12,worker_code:'9701',process_id:9,process_code:'SX3',status:'approved',work_date:'2026-12-20',actual_time:2,total_time:2,deduction_time:0,standard_output:100,training_percent_snapshot:100,actual_output:40,tt_ok:40,tt_ng:0};
test('SX3 owner contract: 20 percent is not a score',()=>{
 const [r]=build([row]);assert.equal(r.actual_time,2);assert.equal(r.planned_output,200);assert.equal(r.actual_output,40);assert.equal(r.percent,20);assert.equal(r.score,null);assert.equal(r.tt_ng,0);
});
test('SX3 zero output and unavailable target remain distinct',()=>{
 const [zero]=build([{...row,actual_output:0,tt_ok:0}]);assert.equal(zero.percent,0);assert.equal(zero.score,null);
 for(const patch of [{standard_output:null},{training_percent_snapshot:null},{actual_time:null},{standard_output:0}]){
 const [r]=build([{...row,...patch}]);assert.equal(r.actual_output,40);assert.equal(r.percent,null);assert.equal(r.score,null);}
});
test('SX3 excludes pending and other processes, deduplicates and rejects fractional output',()=>{
 assert.equal(build([{...row,status:'pending'},{...row,process_id:2,process_code:'MAI'}]).length,0);
 assert.equal(build([row,row])[0].report_count,1);
 const [r]=build([{...row,actual_output:1.5}]);assert.equal(r.actual_output,null);assert.equal(r.score,null);
});
