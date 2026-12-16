'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {preserveGroupIdentity,assertSharedAccountingUnchanged,loadGcAccounting}=require('../services/gcAccountingSnapshotService');
test('GC pending edit cannot replace or manufacture a group identity',()=>{
 assert.deepEqual(preserveGroupIdentity({gc_group_request_id:'r',gc_group_machine_index:0},{gc_group_request_id:'other',note:'n'}),{gc_group_request_id:'r',gc_group_machine_index:0,note:'n'});
 assert.deepEqual(preserveGroupIdentity({}, {gc_group_request_id:'fake'}),{});
});
test('GC shared snapshot conflicts preserve newer physical values',()=>{
 const before={group_request_id:'r',worker_group:{worker_total_hours:8,worker_deduction_hours:null},events:[]};
 assert.doesNotThrow(()=>assertSharedAccountingUnchanged(before,before));
 assert.throws(()=>assertSharedAccountingUnchanged(before,{...before,worker_group:{worker_total_hours:8,worker_deduction_hours:0}}),{code:'GC_SHARED_ACCOUNTING_CONFLICT'});
 assert.throws(()=>assertSharedAccountingUnchanged(undefined,before),{code:'GC_SHARED_ACCOUNTING_CONFLICT'});
});
test('GC snapshot reads shared event once and preserves unknown deduction',async()=>{
 const calls=[],executor={query:async(sql,args)=>{calls.push({sql,args});return [[{id:42,machine_time_hours:8,physical_deduction_hours:null,updated_at:'2026-12-13 00:00:00'}]]}};
 const result=await loadGcAccounting(executor,{process_id:1,operation_mode:'MACHINE'},[{machine_event_id:42},{machine_event_id:42}],{lock:true});
 assert.equal(calls.length,1);assert.match(calls[0].sql,/FOR UPDATE$/);
 assert.equal(result.events[0].state.physical_deduction_hours,null);assert.equal(result.worker_group,null);
});

// Release the pool initialized by transitively loaded services in this test process.
test.after(async () => { await require('../config/db').closePool(); });
