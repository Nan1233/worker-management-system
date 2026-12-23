'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {preserveGroupIdentity,assertSharedAccountingUnchanged,loadGcAccounting}=require('../services/gcAccountingSnapshotService');
const db = require('../config/db');
test.after(async () => { if (typeof db.closePool === 'function') await db.closePool(); });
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

test('individual child cannot change shared GC worker hours or group scope',()=>{
 const {assertIndividualGcEdit,assertGcRestoreIdentity}=require('../services/gcAccountingSnapshotService');
 const row={process_id:1,worker_id:10,operation_mode:'MACHINE',shift:'A',work_date:'2026-12-13',extra_data:{gc_group_request_id:'Group-A'}};
 assert.doesNotThrow(()=>assertIndividualGcEdit(row,{note:'updated'}));
 assert.throws(()=>assertIndividualGcEdit(row,{worker_total_hours:8}),{code:'GC_SHARED_ACCOUNTING_EDIT_REQUIRED'});
 assert.throws(()=>assertIndividualGcEdit(row,{work_date:'2026-12-14'}),{code:'GC_GROUP_SCOPE_INVALID'});
 assert.throws(()=>assertGcRestoreIdentity(row,{...row,extra_data:{gc_group_request_id:'group-a'}}),{code:'GC_SHARED_ACCOUNTING_CONFLICT'});
 assert.doesNotThrow(()=>assertGcRestoreIdentity(row,{...row,note:'previous'}));
});

test('GC shared snapshot uses one batched event query for multiple distinct event ids',async()=>{
 const calls=[],executor={query:async(sql,args)=>{calls.push({sql,args});return [[{id:42,machine_time_hours:18,physical_deduction_hours:null},{id:43,machine_time_hours:20,physical_deduction_hours:1}],[]]}};
 const result=await loadGcAccounting(executor,{process_id:1,operation_mode:'MACHINE'},[{machine_event_id:43},{machine_event_id:42},{machine_event_id:42}],{lock:true});
 assert.equal(calls.length,1);
 assert.deepEqual(calls[0].args,[42,43]);
 assert.equal(result.events[0].state.physical_deduction_hours,null);
 assert.equal(result.events[1].state.machine_time_hours,20);
});
