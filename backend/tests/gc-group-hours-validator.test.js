'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateGcGroupHours}=require('../services/gcGroupHoursValidator');
const input={workerId:1,requestId:'r',workDate:'2026-12-13',shift:'A',workerTotalHours:8,workerDeductionHours:.5};
test('known groups count once and exclude current identity',async()=>{
 const connection={query:async(sql,args)=>{
  assert.match(sql,/gc_group_request_id<>\?/);assert.match(sql,/EXISTS/);assert.match(sql,/FOR UPDATE/);
  assert.deepEqual(args,[1,'2026-12-13',Buffer.from('r')]);
  return [[{shift:'A',worker_total_hours:4,worker_deduction_hours:0}]];
 }};
 const result=await validateGcGroupHours(connection,input);
 assert.equal(result.projectedDay,11.5);assert.equal(result.incoming,7.5);
});
test('daily cap spans shifts and rejects excess',async()=>{
 const connection={query:async()=>[[{shift:'B',worker_total_hours:5,worker_deduction_hours:0}]]};
 await assert.rejects(()=>validateGcGroupHours(connection,input),{code:'GC_WORKER_HOURS_LIMIT_EXCEEDED'});
});
test('unknown hours remain unknown and explicit zero is known',async()=>{
 const connection={query:async()=>[[{shift:'A',worker_total_hours:null,worker_deduction_hours:0}]]};
 const result=await validateGcGroupHours(connection,{...input,workerTotalHours:0,workerDeductionHours:0});
 assert.equal(result.incoming,0);assert.equal(result.projectedDay,null);assert.equal(result.complete,false);
});
