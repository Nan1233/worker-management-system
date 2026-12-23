'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createGroupEditService}=require('../services/gcGroupEditService');
const group={worker_id:10,process_id:1,work_date:'2026-12-13',shift:'A',worker_total_hours:8,worker_deduction_hours:1,group_version:3};
function fixture(role){
 const calls=[];
 const connection={query:async(sql,params)=>{
  calls.push(sql);
  if(sql.startsWith('SELECT id,status')&&sql.includes('production_reports_temp'))return [[{id:1,status:'pending',work_date:group.work_date,shift:'A',operation_mode:'MACHINE'}],[]];
  if(sql.startsWith('SELECT id,status'))return [[],[]];
  if(sql.includes('FROM gc_worker_report_groups'))return [[group],[]];
  if(sql.startsWith('SELECT id FROM workers'))return [[{id:10}],[]];
  throw new Error('Unexpected statement: '+sql);
 }};
 const service=createGroupEditService({db:{},AuditService:{logActivity:async()=>{throw new Error('audit must not execute');}},authorize:async()=>true,scope:async()=>true,transaction:async(_db,_id,fn)=>fn(connection)});
 return {calls,service,actor:{id:2,role}};
}
test('lead cannot circumvent pending proposal ownership through group endpoint',async()=>{
 const {service,actor,calls}=fixture('lead');
 const read=await service.access({actor,workerId:10,requestId:'group-A'});
 assert.equal(read.can_edit,false);
 await assert.rejects(()=>service.access({actor,workerId:10,requestId:'group-A',patch:{worker_total_hours:7,expected_group_version:3,reason:'edit'}}),{code:'PERMISSION_DENIED'});
 assert.ok(calls.every(sql=>!sql.startsWith('UPDATE')));
});
test('manager group read returns version and affected report identity',async()=>{
 const {service,actor}=fixture('manager');
 const read=await service.access({actor,workerId:10,requestId:'group-A'});
 assert.equal(read.group_version,3);assert.deepEqual(read.pending_ids,[1]);assert.equal(read.can_edit,true);
});
