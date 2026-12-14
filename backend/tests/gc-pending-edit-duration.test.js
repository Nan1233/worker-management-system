'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../models/productionTempUpdateModel.js'),'utf8');
const {validateGcSubmissionEvent}=require('../services/machineProductionEventService');
const start=source.indexOf('const pendingDay='),end=source.indexOf('async function lockAndCheckCanPendingScope',start);
const current={process_id:1,worker_id:1,work_date:'2026-12-13',shift:'A'};
const old={machine_id:10,machine_code:'M10',product_code:'P1',machine_event_id:42,participation_start_at:'2026-12-13 08:00:00',participation_end_at:'2026-12-13 14:00:00'};
const line={machine_id:10,machine_code:'M10',product_code:'P1',machine_time_hours:6,deduction_time_hours:1};
const load=context=>vm.runInNewContext(source.slice(start,end)+'\n({preservePendingGcIdentity,lockAndCheckGcPendingScope})',context);
test('same GC run preserves event and historical timestamps with no clock fields in payload',()=>{
 const {preservePendingGcIdentity}=load({});
 const result=preservePendingGcIdentity(current,{},[old],[line])[0];
 assert.equal(result.machine_event_id,42);assert.equal(result.participation_start_at,old.participation_start_at);assert.equal(result.participation_end_at,old.participation_end_at);
 for(const [patch,next] of [[{shift:'B'},line],[{work_date:'2026-12-14'},line],[{}, {...line,machine_id:11,machine_code:'M11'}],[{}, {...line,product_code:'P2'}]]){
  const result=preservePendingGcIdentity(current,patch,[old],[next])[0];
  assert.equal(result.machine_event_id,null);assert.equal(result.participation_start_at,null);
 }
 const changed=preservePendingGcIdentity(current,{},[old],[{...line,machine_event_id:43}])[0];
 assert.equal(changed.machine_event_id,43);assert.equal(changed.participation_start_at,null);
 assert.throws(()=>preservePendingGcIdentity(current,{},[old,{...old,machine_event_id:43}],[line]),{code:'MACHINE_EVENT_AMBIGUOUS'});
});
test('old and new machine scopes lock before duration admission; edit excludes own ID',async()=>{
 const connection={},calls=[];
 const {lockAndCheckGcPendingScope}=load({
  query:async(executor,sql)=>{assert.equal(executor,connection);calls.push(sql.includes('machine_production_events')?'old event':'master');return [];},
  createModel:{lockMachineCapacityKeys:async(process,date,shift,lines,executor)=>{assert.equal(executor,connection);calls.push(date+':'+shift);}},
  validateMachineWorkerCapacityLocked:async args=>{assert.equal(args.executor,connection);assert.equal(args.excludeTempReportId,9);calls.push('capacity');return {valid:true};}
 });
 await lockAndCheckGcPendingScope(connection,current,{work_date:'2026-12-14',shift:'B'},[old],[{...line,machine_id:11,machine_code:'M11'}],9);
 assert.deepEqual(calls,['master','2026-12-13:A','2026-12-14:B','old event','capacity']);
});
test('existing approved event can be retained, but not newly assigned; own pending report excluded',async()=>{
 const event={...old,id:42,process_id:1,work_date:current.work_date,shift:'A',status:'approved',max_workers_per_machine:2};
 const args={processId:1,workDate:current.work_date,shift:'A',line:{...line,machine_event_id:42},workerId:1,lock:true,excludeTempReportId:9};
 const queries=[];
 const query=async(sql,params)=>{queries.push({sql,params});return sql.includes('machine_production_events e')?[event]:[{worker_id:2}];};
 await assert.rejects(()=>validateGcSubmissionEvent({...args,query}),{code:'MACHINE_EVENT_DIMENSION_MISMATCH'});
 assert.equal(await validateGcSubmissionEvent({...args,query,retainedExistingEvent:true}),42);
 assert.ok(queries.some(x=>x.sql.includes('r.id<>?')&&x.params.includes(9)));
});
test('GC edit rechecks capacity before persistence and disables ambiguous persistence fallback',()=>{
 const admission=source.indexOf('await lockAndCheckGcPendingScope(connection,current,data,oldSnapshot');
 const write=source.indexOf('UPDATE production_reports_temp SET',admission);
 assert.ok(admission>=0&&write>admission);
 assert.match(source,/const preserveEventLinks = !gcPendingEdit/);
 assert.match(source,/excludeTempReportId:id/);
});
