'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {groupKey,netHours,createWorkerGroup,readWorkerGroup,updateWorkerGroupHours,updatePhysicalDeduction}=require('../models/gcAccountingModel');
test('group identity is worker scoped and exact',()=>{
 assert.notDeepEqual(groupKey(1,'abc'),groupKey(2,'abc'));
 assert.notDeepEqual(groupKey(1,'abc'),groupKey(1,'ABC'));
 assert.throws(()=>groupKey(1,' abc'),{code:'GC_GROUP_ID_INVALID'});
});
test('approved example and unknown history',()=>{
 assert.equal(netHours(8,1)+netHours(6,.5),12.5);
 assert.equal(netHours(8,.5),7.5);
 assert.equal(netHours(8,null),null);
 assert.equal(netHours(null,0),null);
 assert.throws(()=>netHours(1,2),{code:'GC_DEDUCTION_EXCEEDS_GROSS'});
});
test('group persistence writes once and retains explicit null',async()=>{
 const calls=[],connection={query:async(sql,args)=>{calls.push({sql,args});return sql.startsWith('INSERT')?[{affectedRows:1,insertId:0},[]]:[[],[]]}};
 await createWorkerGroup(connection,{workerId:1,requestId:'r',processId:1,workDate:'2026-12-13',shift:'A',workerTotalHours:8,workerDeductionHours:null});
 assert.equal(calls.length,1);assert.match(calls[0].sql,/^INSERT INTO gc_worker_report_groups/);
 assert.deepEqual(calls[0].args,[1,Buffer.from('r'),1,'2026-12-13','A',8,null]);
 assert.equal(await readWorkerGroup(connection,1,'r',{lock:true}),null);
 assert.match(calls[1].sql,/FOR UPDATE$/);
});
test('group edit locks existing scoped row before updating independent hours',async()=>{
 const calls=[],connection={query:async(sql,args)=>{calls.push({sql,args});return sql.startsWith('UPDATE')?[{affectedRows:1},[]]:[[{process_id:1,work_date:'2026-12-13',shift:'A',group_version:1}],[]]}};
 await updateWorkerGroupHours(connection,{workerId:1,requestId:'r',processId:1,workDate:'2026-12-13',shift:'A',workerTotalHours:8,workerDeductionHours:.5,expectedVersion:1});
 assert.match(calls[0].sql,/FOR UPDATE$/);assert.deepEqual(calls[1].args,[8,.5,1,Buffer.from('r'),1]);
});
test('event deduction update locks event and does not alter participant hours',async()=>{
 const calls=[],connection={query:async(sql,args)=>{calls.push({sql,args});return sql.startsWith('UPDATE')?[{affectedRows:1},[]]:[[{id:42,machine_time_hours:8}],[]]}};
 await updatePhysicalDeduction(connection,42,1);
 assert.match(calls[0].sql,/FOR UPDATE$/);
 assert.equal(calls[1].sql,'UPDATE machine_production_events SET physical_deduction_hours=? WHERE id=? AND process_id=1');
 assert.deepEqual(calls[1].args,[1,42]);
 await assert.rejects(()=>updatePhysicalDeduction(connection,42,9),{code:'GC_DEDUCTION_EXCEEDS_GROSS'});
});

test('stale group version cannot write',async()=>{
 const calls=[],connection={query:async(sql)=>{calls.push(sql);return [[{process_id:1,work_date:'2026-12-13',shift:'A',group_version:2}],[]]}};
 await assert.rejects(()=>updateWorkerGroupHours(connection,{workerId:1,requestId:'r',processId:1,workDate:'2026-12-13',shift:'A',workerTotalHours:8,workerDeductionHours:.5,expectedVersion:1}),{code:'GC_GROUP_VERSION_CONFLICT'});
 assert.equal(calls.length,1);
});

test.after(async()=>{await require('../config/db').closePool();});
