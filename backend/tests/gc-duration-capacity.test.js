'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateMachineWorkerCapacityLocked}=require('../domain/factoryMachineRuleService');
const line=(machine_code='M1',machine_time_hours=6)=>({machine_code,machine_time_hours,deduction_time_hours:1});
const row=(worker_id,machine_code,hours,line_id)=>({...line(machine_code,hours),worker_id,line_id,source:'approved'});
const check=(machineLines,rows=[],max=1)=>validateMachineWorkerCapacityLocked({processCode:'GC',processId:1,workerId:1,workDate:'2026-12-13',shift:'A',machineLines,executor:{query:async(sql)=>[sql.includes('FROM machines')?machineLines.map(l=>({machine_code:l.machine_code,max_workers_per_machine:max})):sql.includes('production_reports_temp')?[]:rows]}});
test('GC duration admission accepts missing clocks and single machine handover within 12 gross hours',async()=>{
 assert.equal((await check([line()],[row(2,'M1',6,1)])).valid,true);
 assert.equal((await check([line()],[row(2,'M1',7,1)])).valid,false);
 assert.equal((await check([{machine_code:'M1'}])).valid,false);
});
test('shared GC capacity counts participation slots, not physical machine hours',async()=>{
 assert.equal((await check([line('M1',12)],[row(2,'M1',12,1)],2)).valid,true);
 assert.equal((await check([line('M1',12)],[row(2,'M1',12,1),row(3,'M1',1,2)],2)).valid,false);
 assert.equal((await check([line('M1',7)],[row(1,'M1',6,1)],2)).valid,false);
});
test('GC four-machine cap spans reports and duplicate joined rows count once',async()=>{
 assert.equal((await check([line('M5')],[1,2,3,4].map(n=>row(1,'M'+n,1,n)),2)).valid,false);
 const old=row(2,'M1',6,1);
 assert.equal((await check([line()],[old,{...old}])).valid,true);
});
test('historical timestamps do not become prerequisites for duration admission',async()=>{
 const old={...row(2,'M1',6,1),participation_start_at:'2026-12-13 08:00:00',participation_end_at:'2026-12-13 14:00:00'};
 const before=JSON.stringify(old);
 assert.equal((await check([line()],[old])).valid,true);
 assert.equal(JSON.stringify(old),before);
});
