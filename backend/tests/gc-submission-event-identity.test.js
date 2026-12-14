'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {validateGcSubmissionEvent}=require('../services/machineProductionEventService');
const {buildGiaCongMachineAccounting}=require('../services/giaCongMachineAccounting');
const event={id:42,process_id:1,machine_id:10,machine_code:'M10',product_code:'P1',work_date:'2026-12-13',shift:'A',status:'pending',max_workers_per_machine:2,machine_time_hours:8,physical_counted_output:100};
const line={machine_event_id:42,machine_id:10,machine_code:'M10',product_code:'P1',machine_time_hours:6,deduction_time_hours:1};
const args={processId:1,workDate:event.work_date,shift:'A',line,workerId:2};
test('explicit valid event identity is preserved; omitted ID does not infer a run',async()=>{
 const query=async()=>[event];
 assert.equal(await validateGcSubmissionEvent({...args,query}),42);
 assert.equal(await validateGcSubmissionEvent({...args,line:{...line,machine_event_id:undefined},query:async()=>{throw Error('unexpected read')}}),null);
});
test('invalid identifiers and mismatched dimensions or closed event are rejected',async()=>{
 for(const patch of [{machine_id:11},{product_code:'P2'},{work_date:'2026-12-14'},{shift:'B'},{process_id:2},{status:'approved'},{max_workers_per_machine:1}]){
  await assert.rejects(()=>validateGcSubmissionEvent({...args,query:async()=>[{...event,...patch}]}),{code:'MACHINE_EVENT_DIMENSION_MISMATCH'});
 }
 for(const id of [0,-1,'bad',true])await assert.rejects(()=>validateGcSubmissionEvent({...args,line:{...line,machine_event_id:id},query:async()=>[]}),{code:'MACHINE_EVENT_INVALID'});
 await assert.rejects(()=>validateGcSubmissionEvent({...args,query:async()=>[]}),{code:'MACHINE_EVENT_DIMENSION_MISMATCH'});
});
test('locked event admits second worker and rejects third worker',async()=>{
 const calls=[];
 const query=async sql=>{calls.push(sql);return sql.includes('machine_production_events e')?[event]:sql.includes('production_reports_temp')?[{worker_id:1}]:[];};
 assert.equal(await validateGcSubmissionEvent({...args,query,lock:true}),42);
 assert.ok(calls.every(sql=>sql.includes('FOR UPDATE')));
 await assert.rejects(()=>validateGcSubmissionEvent({...args,lock:true,query:async sql=>sql.includes('machine_production_events e')?[event]:[{worker_id:1},{worker_id:3}]}),{code:'MACHINE_WORKER_LIMIT_EXCEEDED'});
});
test('same event counts physical hours once; equal independent events remain distinct',()=>{
 const events=new Map([[42,event],[43,{...event,id:43}]]);
 const shared=buildGiaCongMachineAccounting({machineLines:[line,{...line}]},events);
 const separate=buildGiaCongMachineAccounting({machineLines:[line,{...line,machine_event_id:43}]},events);
 assert.equal(shared.grossHours,8);assert.equal(separate.grossHours,16);
 assert.equal(event.physical_counted_output,100);
});
test('source preserves validated ID and rechecks within submission transaction before writes',()=>{
 const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
 const validator=read('services/machineLineValidationService.js'),submission=read('services/productionTempSubmissionService.js'),model=read('models/productionTempCreateModel.js');
 assert.match(validator,/machine_event_id:validatedEventId/);
 const lock=submission.indexOf('await createModel.lockMachineCapacityKeys(data.process_id');
 const verify=submission.indexOf('validateGcSubmissionEvent({',lock);
 const write=submission.indexOf('await createModel.create(data, parentConnection)',verify);
 assert.ok(lock>=0&&verify>lock&&write>verify);
 assert.match(submission.slice(verify,verify+450),/query:\(sql,params\)=>query\(parentConnection,sql,params\)/);
 assert.match(model,/reportId, Number\(line.machine_event_id\) \|\| null/);
});
