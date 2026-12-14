'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../services/productionTempSubmissionService.js'),'utf8');
const {validateCanParticipation}=require('../domain/factoryMachineRuleService');
const {checkCanCapacity}=require('../domain/canCapacityTransaction');
const data={process_id:8,work_date:'2026-12-13',shift:'A',operation_mode:'MACHINE',total_time:5,actual_time:4,deduction_time:1};
const machineLines=[{machine_id:10,machine_code:'C10',machine_time_hours:6,actual_time_hours:5,deduction_time_hours:1}];
test('staged new CAN/EP submission preflight accepts clock-free duration and rejects missing worker hours',()=>{
 const start=source.indexOf('    if (participationReady(data.process_id,authoritativeCode)) {');
 const end=source.indexOf('    data.process_code = authoritativeCode;',start);
 assert.ok(start>=0&&end>start);
 const block=source.slice(start,end);
 for(const process_id of [8,7]){
  const run=patch=>vm.runInNewContext(block,{data:{...data,process_id,...patch},machineLines,workerId:1,authoritativeCode:process_id===8?'CAN':'EP',participationReady:()=>true,require:()=>({validateCanParticipation})});
  assert.doesNotThrow(()=>run({}));
  assert.throws(()=>run({total_time:undefined}),{code:'MACHINE_WORKER_LIMIT_EXCEEDED'});
 }
 assert.equal(Object.hasOwn(machineLines[0],'participation_start_at'),false);
});
test('staged admission passes independent totals to capacity on the transaction connection before persistence',async()=>{
 const start=source.indexOf('async function lockAndCheckCanSubmissionScope('),end=source.indexOf('\nconst { buildLogicalDuplicateKey }',start);
 assert.ok(start>=0&&end>start);
 const calls=[],connection={};
 const helper=vm.runInNewContext(source.slice(start,end)+'\nlockAndCheckCanSubmissionScope',{createModel:{lockCanParticipationKeys:async(scope,executor)=>{assert.equal(executor,connection);calls.push('lock');}},query:async(executor,sql)=>{assert.equal(executor,connection);calls.push('read');return [];},require:()=>({checkCanCapacity})});
 const result=await helper(connection,{processId:8,machineLines,workerId:1,workDate:data.work_date,shift:data.shift,totalTime:data.total_time,actualTime:data.actual_time,deductionTime:data.deduction_time});
 assert.equal(result.valid,true);assert.equal(result.machineHours,6);assert.equal(result.workerHours,5);
 assert.deepEqual(calls,['lock','read','read']);
 const admission=source.indexOf('await lockAndCheckCanSubmissionScope(parentConnection');
 const begin=source.indexOf('await beginReadCommittedTransaction(parentConnection)');
 const persist=source.indexOf('await createModel.create(data, parentConnection)',admission);
 const commit=source.indexOf('await commit(parentConnection)',persist);
 assert.ok(begin<admission&&admission<persist&&persist<commit);
 assert.match(source.slice(admission,admission+500),/totalTime:data.total_time, actualTime:data.actual_time, deductionTime:data.deduction_time/);
});
