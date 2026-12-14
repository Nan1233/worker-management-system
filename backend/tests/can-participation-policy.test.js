'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateCanParticipation}=require('../domain/factoryMachineRuleService');
const {normalizeCanParticipation}=require('../services/machineLineValidationService');
const line=(machine,start,end)=>({machine_code:machine,participation_start_at:'2026-12-13 '+start+':00',participation_end_at:'2026-12-13 '+end+':00'});
test('CAN intervals allow adjacent transfers but reject worker or machine overlap',()=>{
 const incoming=line('C2','09:00','10:00');
 const check=occupied=>!canConflicts(incoming,1,occupied);
 assert.equal(check([{...line('C1','08:00','09:00'),worker_id:1}]),true);
 assert.equal(check([{...line('C1','08:30','09:30'),worker_id:1}]),false);
 assert.equal(check([{...line('C2','09:30','10:30'),worker_id:2}]),false);
 assert.equal(check([{...line('C3','09:30','10:30'),worker_id:2}]),true);
 assert.equal(check([{machine_code:'C2',worker_id:2}]),false);
 assert.equal(check([{machine_code:'C1',worker_id:1}]),false);
 assert.equal(normalizeCanParticipation({}),null);
 assert.equal(normalizeCanParticipation({...incoming,participation_start_at:'2026-02-30 09:00:00'}),null);
 assert.equal(normalizeCanParticipation(incoming).participation_start_at,'2026-12-13 09:00:00.000');
});

const {checkCanDuration,canConflicts}=require('../domain/canParticipationPolicy');
const duration=(machine='C2',machineHours=6,workerHours=4)=>({machine_code:machine,work_date:'2026-12-13',shift:'A',machine_time_hours:machineHours,actual_time_hours:machineHours-1,deduction_time_hours:1,total_time:workerHours,actual_time:workerHours-0.5,deduction_time:0.5});
test('CAN/EP duration admission does not require timestamps and separates gross machine and worker budgets',()=>{
 const incoming=duration(), rows=[{...duration('C2',6,8),worker_id:2},{...duration('C1',5,8),worker_id:1}];
 const result=checkCanDuration({incoming,workerId:1,rows});
 assert.deepEqual(result,{valid:true,reason:null,machineHours:12,workerHours:12});
 assert.equal(canConflicts(incoming,1,rows),false);
 assert.equal(Object.hasOwn(incoming,'participation_start_at'),false);
});
test('duration limits reject machine or worker excess independently and isolate date and shift',()=>{
 const incoming=duration();
 const check=rows=>checkCanDuration({incoming,workerId:1,rows});
 assert.equal(check([{...duration('C2',7,2),worker_id:2}]).reason,'DURATION_LIMIT_EXCEEDED');
 assert.equal(check([{...duration('C1',2,9),worker_id:1}]).reason,'DURATION_LIMIT_EXCEEDED');
 assert.equal(check([{...duration('C2',9,9),worker_id:1,shift:'B'},{...duration('C2',9,9),worker_id:1,work_date:'2026-12-14'}]).valid,true);
 assert.equal(check([{...duration('C2'),worker_id:2,machine_time_hours:null}]).reason,'DURATION_DATA_REQUIRED');
 assert.equal(checkCanDuration({incoming:{...incoming,total_time:undefined},workerId:1}).reason,'DURATION_DATA_REQUIRED');
});
test('historical timestamps are not reconstructed or required for duration admission',()=>{
 const incoming=duration(),historical={...duration('C2',6,5),...line('C2','08:00','14:00'),worker_id:2};
 const before=JSON.stringify(historical);
 assert.equal(checkCanDuration({incoming,workerId:1,rows:[historical]}).valid,true);
 assert.equal(JSON.stringify(historical),before);
});
test('edit exclusion is namespace-aware and repeated report copies count once',()=>{
 const incoming=duration(),own={...duration('C2',6,4),source:'temp',report_id:9,worker_id:1};
 const other={...duration('C2',6,4),source:'approved',report_id:9,worker_id:2};
 const result=checkCanDuration({incoming,workerId:1,rows:[own,other,{...other}],excludeTempReportId:9});
 assert.deepEqual(result,{valid:true,reason:null,machineHours:12,workerHours:4});
 assert.equal(checkCanDuration({incoming,workerId:1,rows:[own,other]}).valid,false);
});

test('CAN/EP public validator accepts clock-free scoped duration and enforces exactly one machine',()=>{
 const incoming=duration(), args={machineLines:[incoming],workerId:1};
 const result=validateCanParticipation(args);
 assert.equal(result.valid,true);assert.equal(result.machineHours,6);assert.equal(result.workerHours,4);
 for(const machineLines of [[],[incoming,incoming],[null]])assert.equal(validateCanParticipation({...args,machineLines}).valid,false);
 assert.equal(Object.hasOwn(incoming,'participation_start_at'),false);
});
test('public validator uses independent parent worker totals and rejects missing or excessive duration',()=>{
 const incoming=duration(),args={machineLines:[incoming],workerId:1};
 assert.equal(validateCanParticipation({...args,totalTime:undefined,machineLines:[{...incoming,total_time:undefined}]}).reason,'DURATION_DATA_REQUIRED');
 assert.equal(validateCanParticipation({...args,totalTime:null}).reason,'DURATION_DATA_REQUIRED');
 assert.equal(validateCanParticipation({...args,occupied:[{...duration('C2',7,2),worker_id:2}]}).reason,'DURATION_LIMIT_EXCEEDED');
 assert.equal(validateCanParticipation({...args,occupied:[{...duration('C1',2,9),worker_id:1}]}).reason,'DURATION_LIMIT_EXCEEDED');
 assert.equal(validateCanParticipation({...args,occupied:[{...duration('C2',6,8),worker_id:2},{...duration('C1',5,8),worker_id:1}]}).valid,true);
 assert.equal(validateCanParticipation({...args,shift:'X'}).reason,'DURATION_SCOPE_INVALID');
});
test('public validator preserves historical clocks and excludes only the edited report namespace',()=>{
 const incoming={...duration(),...line('C2','09:00','15:00')};
 const before=JSON.stringify(incoming);
 const own={...incoming,worker_id:1,source:'temp',report_id:9};
 const other={...duration(),worker_id:2,source:'approved',report_id:9};
 const result=validateCanParticipation({machineLines:[incoming],workerId:1,occupied:[own,other],excludeTempReportId:9});
 assert.equal(result.valid,true);assert.equal(result.machineHours,12);assert.equal(result.workerHours,4);
 assert.equal(JSON.stringify(incoming),before);
 assert.equal(validateCanParticipation({machineLines:[incoming],workerId:1,occupied:[own,other]}).valid,false);
});

test('scoped CAN/EP admission checks known overlaps independently of duration and allows unknown clocks',()=>{
 const incoming={...duration('C2',2,2),...line('C2','09:00','11:00')};
 const check=row=>checkCanDuration({incoming,workerId:1,rows:[row]});
 for(const row of [{...duration('C1',2,2),...line('C1','10:00','12:00'),worker_id:1},{...duration('C2',2,2),...line('C2','10:00','12:00'),worker_id:2}])assert.equal(check(row).reason,'PARTICIPATION_OVERLAP');
 assert.equal(check({...duration('C2',2,2),worker_id:2}).valid,true);
 assert.equal(check({...duration('C2',2,2),...line('C2','11:00','13:00'),worker_id:2}).valid,true);
 assert.equal(check({...duration('C2',11,2),worker_id:2}).reason,'DURATION_LIMIT_EXCEEDED');
});
