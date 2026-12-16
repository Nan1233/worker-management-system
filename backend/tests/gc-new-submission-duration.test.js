'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {validateMachineWorkerCapacityLocked}=require('../domain/factoryMachineRuleService');
const {addGiaCongPhysicalMachineHours}=require('../services/giaCongPhysicalMachineHours');
const source=fs.readFileSync(path.join(__dirname,'../services/productionTempSubmissionService.js'),'utf8');
const line=(machine_code='M1',machine_time_hours=6)=>({machine_code,machine_time_hours,deduction_time_hours:1});
const run=async(machineLines,occupied=[],max=1)=> {
 const begin=source.indexOf("            } else if (machineLines.length) {",source.indexOf('await assertNoLogicalDuplicate(data, parentConnection)'));
 const end=source.indexOf('            try {',begin);
 assert.ok(begin>=0&&end>begin);
 const block=source.slice(begin,end).replace(/^\s*\} else if/,'if');
 const calls=[],connection={query:async sql=>[sql.includes('FROM machines')?machineLines.map(l=>({machine_code:l.machine_code,max_workers_per_machine:max})):sql.includes('production_reports_temp')?[]:occupied]};
 const context={machineLines,authoritativeCode:'GC',workerId:1,data:{process_id:1,worker_id:1,work_date:'2026-12-13',shift:'A'},parentConnection:connection,
 query:async(executor,sql,params)=>{assert.equal(executor,connection);assert.match(sql,/workers.*FOR UPDATE/);assert.equal(params[0],1);calls.push('worker');},
 createModel:{lockMachineCapacityKeys:async(...args)=>{assert.equal(args[4],connection);calls.push('machine');}},
 validateMachineWorkerCapacityLocked:async args=>{assert.equal(args.executor,connection);calls.push('capacity');return validateMachineWorkerCapacityLocked(args);}};
 await vm.runInNewContext('(async()=>{'+block+'})()',context);
 assert.deepEqual(calls,['worker','machine','capacity']);
};
test('new GC admission accepts clock-free single and multiple machines',async()=>{
 await run([line()]);await run([1,2,3,4].map(n=>line('M'+n)));
 await assert.rejects(()=>run([1,2,3,4,5].map(n=>line('M'+n))),{code:'MACHINE_WORKER_LIMIT_EXCEEDED'});
});
test('GC handover and shared participation respect configured gross budgets',async()=>{
 await run([line()],[{...line(),worker_id:2,source:'approved',line_id:1}]);
 await run([line('M1',12)],[{...line('M1',12),worker_id:2,source:'approved',line_id:1}],2);
 await assert.rejects(()=>run([line('M1',7)],[{...line(),worker_id:2,source:'approved',line_id:1}]),{code:'MACHINE_WORKER_LIMIT_EXCEEDED'});
});
test('same-worker admissions on disjoint machines use a common worker lock before capacity read',async()=>{
 let tail=Promise.resolve(),rows=[];
 const submit=async(machineLines)=>{
  const previous=tail;let release;tail=new Promise(resolve=>{release=resolve});await previous;
  try{await run(machineLines,rows);rows.push(...machineLines.map((l,i)=>({...l,worker_id:1,source:'approved',line_id:rows.length+i+1})));return true;}
  catch(e){assert.equal(e.code,'MACHINE_WORKER_LIMIT_EXCEEDED');return false;}finally{release();}
 };
 assert.deepEqual(await Promise.all([submit([line('M1'),line('M2'),line('M3')]),submit([line('M4'),line('M5')])]),[true,false]);
});
test('physical event hours are counted once even for two participant lines',()=>{
 const events=new Map([[42,{machine_time_hours:8,physical_counted_output:100}]]),seenEvents=new Set();
 let grossHours=0;
 for(const worker_id of [1,2])grossHours=addGiaCongPhysicalMachineHours({line:{worker_id,machine_event_id:42,machine_time_hours:6},events,seenEvents,grossHours}).grossHours;
 assert.equal(grossHours,8);assert.equal(seenEvents.size,1);
});
test('submission admission precedes persistence on same transaction connection',()=>{
 const begin=source.indexOf('await beginReadCommittedTransaction(parentConnection)');
 const admission=source.indexOf('await validateMachineWorkerCapacityLocked({',begin);
 const persist=source.indexOf('await createModel.create(data, parentConnection)',admission);
 const commit=source.indexOf('await commit(parentConnection)',persist);
 assert.ok(begin>=0&&begin<admission&&admission<persist&&persist<commit);
 assert.match(source,/replaceMachineLines\(tempId, machineLines, parentConnection/);
 assert.match(source,/replaceMachineLinesBatch\(machineLineGroups, parentConnection/);
});
