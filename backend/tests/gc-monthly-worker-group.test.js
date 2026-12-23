'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildGcMonthlyScoreSummaries}=require('../services/gcMonthlyScoreSummary');
test('GC monthly counts group attendance once without dropping credited output',()=>{
 const row={process_code:'GC',status:'approved',worker_id:1,work_date:'2026-12-01',operation_mode:'MACHINE',monthly_worker_group_id:7,worker_participation_hours:6,worker_deduction_snapshot:2,actual_time:2,actual_output:100,standard_output:100,training_percent_snapshot:100};
 const [result]=buildGcMonthlyScoreSummaries([{...row,id:1},{...row,id:2}]);
 assert.equal(result.worker_hours,6);
 assert.equal(result.worker_deduction_hours,2);
 assert.equal(result.report_count,2);
});


test('GC monthly projection rejects impossible worker deduction independently of physical events',()=>{
 const {gcMonthlyWorkerProjection}=require('../services/gcMonthlyAccountingData');
 for(const alias of ['r','pr']){
  const sql=gcMonthlyWorkerProjection(alias);
  const clauses=sql.split(' AS worker_participation_hours,');
  assert.equal(clauses.length,2);
  assert.match(clauses[1],/g\.worker_total_hours IS NULL/);
  assert.match(clauses[1],/g\.worker_deduction_hours IS NULL/);
  assert.match(clauses[1],/g\.worker_deduction_hours>g\.worker_total_hours/);
  assert.match(clauses[1],/ELSE (?:r|pr)\.deduction_time END AS worker_deduction_snapshot/);
 }
});


test('GC shared worker group conflicting attendance snapshots fail closed regardless of row order',()=>{
 const row={id:1,process_code:'GC',status:'approved',worker_id:1,work_date:'2026-12-01',operation_mode:'MACHINE',monthly_worker_group_id:7,worker_participation_hours:6,worker_deduction_snapshot:2,actual_time:2,actual_output:100,standard_output:100,training_percent_snapshot:100};
 const conflict={...row,id:2,worker_participation_hours:5,worker_deduction_snapshot:1};
 for(const rows of [[row,conflict],[conflict,row]]){
  const [result]=buildGcMonthlyScoreSummaries(rows);
  assert.equal(result.worker_hours,null);
  assert.equal(result.worker_deduction_hours,null);
  assert.equal(result.report_count,2);
  assert.equal(result.actual_output,200);
 }
});
