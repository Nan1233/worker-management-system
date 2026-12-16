'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {canCapacityScopes,canIdentityKeys,checkCanCapacity}=require('../domain/canCapacityTransaction');
const scope={workerId:1,workDate:'2026-12-13',shift:'A',totalTime:5,actualTime:4,deductionTime:1,machineLines:[{machine_id:10,machine_code:'C10',machine_time_hours:6,actual_time_hours:5,deduction_time_hours:1}]};
const row=(overrides={})=>({source:'approved',report_id:9,worker_id:2,work_date:scope.workDate,shift:scope.shift,machine_id:10,machine_code:'C10',machine_time_hours:6,actual_time_hours:5,deduction_time_hours:1,total_time:5,actual_time:4,deduction_time:1,...overrides});
test('CAN/EP keys admit missing clocks and preserve broad identity locks alongside shift keys',()=>{
 const keys=canCapacityScopes(scope),other=canCapacityScopes({...scope,workDate:'2026-12-14',shift:'B'});
 for(const key of canIdentityKeys(scope)){assert.ok(keys.includes(key));assert.ok(other.includes(key));}
 assert.ok(keys.includes('can-capacity:worker:1:2026-12-13:A'));
 assert.ok(keys.includes('can-capacity:machine-id:10:2026-12-13:A'));
 assert.notDeepEqual(keys,other);
 assert.throws(()=>canCapacityScopes({...scope,machineLines:[]}),{code:'CAN_CAPACITY_SCOPE_INVALID'});
 assert.throws(()=>canCapacityScopes({...scope,shift:'X'}),{code:'CAN_CAPACITY_SCOPE_INVALID'});
});
test('duration capacity reads both namespaces with scoped locking SQL and independently checks hours',async()=>{
 const queries=[];
 const query=async(sql,params)=>{queries.push({sql,params});return sql.includes('production_reports_temp')?[]:[row()];};
 const result=await checkCanCapacity({...scope,query,excludeTempReportId:3,processId:7});
 assert.equal(result.valid,true);assert.equal(result.machineHours,12);assert.equal(result.workerHours,5);
 assert.equal(queries.length,2);assert.ok(queries.every(x=>x.sql.includes('FOR UPDATE')&&x.sql.includes('7,60003')&&x.sql.includes('r.total_time')));
 assert.deepEqual(queries[0].params,['2026-12-13','A',null,null,1,10,10,'C10',3]);
 assert.ok(queries.every(({params})=>!params.some(value=>value===undefined)),'optional interval bounds must be bound as SQL NULL, never undefined');
});
test('machine and worker limits reject separately; historical clocks are irrelevant',async()=>{
 for(const occupied of [row({machine_time_hours:7,actual_time_hours:6}),row({worker_id:1,machine_id:11,machine_code:'C11',total_time:8,actual_time:7})]){
  const result=await checkCanCapacity({...scope,query:async sql=>sql.includes('production_reports_temp')?[]:[occupied]});
  assert.equal(result.valid,false);assert.equal(result.reason,'DURATION_LIMIT_EXCEEDED');
 }
 const historical=row({participation_start_at:'2026-12-13 08:00:00',participation_end_at:'2026-12-13 14:00:00'});
 assert.equal((await checkCanCapacity({...scope,query:async sql=>sql.includes('production_reports_temp')?[]:[historical]})).valid,true);
});
test('edit excludes own namespace only and duplicate joins do not inflate duration',async()=>{
 const own=row({source:'temp',report_id:9,worker_id:1});
 const other=row();
 const result=await checkCanCapacity({...scope,excludeTempReportId:9,query:async sql=>sql.includes('production_reports_temp')?[own]:[other,{...other}]});
 assert.equal(result.valid,true);assert.equal(result.machineHours,12);assert.equal(result.workerHours,5);
});
test('missing caller duration fails closed before occupancy reads',async()=>{
 const result=await checkCanCapacity({...scope,totalTime:undefined,query:async()=>{throw Error('must not query')}});
 assert.equal(result.valid,false);assert.equal(result.reason,'DURATION_DATA_REQUIRED');
});
// Model the caller transaction contract with a shared lock and committed rows.
// This is not a database locking/integration test.
test('serialized concurrent admissions reject excess and caller rollback leaves no second row',async()=>{
 let tail=Promise.resolve(),committed=[],rollbacks=0;
 async function submit(workerId){
  const previous=tail;let release;tail=new Promise(resolve=>{release=resolve});await previous;
  try{
   const attempt={...scope,workerId,machineLines:[{...scope.machineLines[0],machine_time_hours:7,actual_time_hours:6}]};
   assert.ok(canCapacityScopes(attempt).includes('can-capacity:machine-id:10:2026-12-13:A'));
   const result=await checkCanCapacity({...attempt,query:async sql=>sql.includes('production_reports_temp')?committed.slice():[]});
   if(!result.valid)throw Object.assign(new Error(result.reason),{code:result.reason});
   committed.push(row({source:'temp',report_id:workerId,worker_id:workerId,machine_time_hours:7,actual_time_hours:6}));
   return true;
  }catch(error){rollbacks++;assert.equal(error.code,'DURATION_LIMIT_EXCEEDED');return false;}
  finally{release();}
 }
 assert.deepEqual(await Promise.all([submit(1),submit(2)]),[true,false]);
 assert.equal(committed.length,1);assert.equal(rollbacks,1);
});
