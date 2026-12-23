'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateGcGroupHours}=require('../services/gcGroupHoursValidator');
const input={workerId:1,requestId:'r',workDate:'2026-12-13',shift:'A',workerTotalHours:8,workerDeductionHours:.5};
test('shared daily total excludes current GC MACHINE group from approved and pending copies',async()=>{
 const connection={query:async(sql,args)=>{
  assert.equal((sql.match(/<=> \?/g)||[]).length,2);
  assert.match(sql,/GROUP BY group_key/);
  assert.match(sql,/ELSE pr.actual_time/);
  assert.deepEqual(args,[1,'2026-12-13',Buffer.from('r'),1,'2026-12-13',Buffer.from('r')]);
  return [[{counted_hours:4,unknown_groups:0}]];
 }};
 const result=await validateGcGroupHours(connection,input);
 assert.equal(result.projectedDay,11.5);assert.equal(result.incoming,7.5);
});
test('daily cap spans all shifts and processes and rejects known excess',async()=>{
 const connection={query:async()=>[[{counted_hours:5,unknown_groups:1}]]};
 await assert.rejects(()=>validateGcGroupHours(connection,input,{enforceDailyLimit:true}),{code:'GC_WORKER_HOURS_LIMIT_EXCEEDED'});
});
test('unknown historical groups remain unknown and explicit zero is known',async()=>{
 const connection={query:async()=>[[{counted_hours:3,unknown_groups:1}]]};
 const result=await validateGcGroupHours(connection,{...input,workerTotalHours:0,workerDeductionHours:0});
 assert.equal(result.incoming,0);assert.equal(result.projectedDay,null);assert.equal(result.complete,false);assert.equal(result.knownProjectedDay,3);
});

test('disabled daily cap preserves GC group accounting while leaving explicit group-hour validation intact',async()=>{
 const connection={query:async()=>[[{counted_hours:8,unknown_groups:0}]]};
 const current=await validateGcGroupHours(connection,input);
 assert.equal(current.knownProjectedDay,15.5);
 assert.equal(current.projectedDay,15.5);
 await assert.rejects(()=>validateGcGroupHours(connection,{...input,workerTotalHours:1,workerDeductionHours:2}),{code:'GC_DEDUCTION_EXCEEDS_GROSS'});
});
