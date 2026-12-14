'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../services/approvedReportEditService.js'),'utf8');
const start=source.indexOf('function buildGcApprovedDurationUpdates('),end=source.indexOf('// Staged CAN-05',start);
const build=vm.runInNewContext(source.slice(start,end)+'\nbuildGcApprovedDurationUpdates',{httpError:(status,code,message)=>Object.assign(Error(message),{status,code})});
const line={id:1,machine_id:10,machine_code:'M10',machine_event_id:42,machine_time_hours:6,deduction_time_hours:1,standard_output:100,ok_quantity:500,maximum_output:600,participation_start_at:'2026-12-13 08:00:00',participation_end_at:'2026-12-13 14:00:00'};
test('clock-free approved GC edit changes participation hours and plan, not event identity or history',()=>{
 const result=build([line],[{id:1,machine_time_hours:7}])[0];
 assert.equal(result.machine_time_hours,7);assert.equal(result.maximum_output,700);
 assert.equal(result.machine_event_id,42);assert.equal(result.participation_start_at,line.participation_start_at);assert.equal(result.participation_end_at,line.participation_end_at);
 assert.equal(line.machine_time_hours,6);
});
test('invalid hours, scope changes and physical shared-event deduction edits are rejected',()=>{
 for(const patch of [{id:1,machine_time_hours:13},{id:1,machine_time_hours:1},{id:1,machine_id:11},{id:1,participation_start_at:'2026-12-13 09:00:00'}])
  assert.throws(()=>build([line],[patch]),{code:'MACHINE_DURATION_INVALID'});
 assert.throws(()=>build([line],[{id:1,deduction_time_hours:2}]),{code:'MACHINE_EVENT_EDIT_REQUIRED'});
 assert.throws(()=>build([{...line,machine_event_id:null}],[{id:1,deduction_time_hours:2}]),{code:'GC_DEDUCTION_EDIT_REQUIRES_CONTRACT'});
});
test('approved duration edit locks worker before machine and requires optimistic version',()=>{
 const worker=source.indexOf("SELECT id FROM workers WHERE id=? FOR UPDATE");
 const machine=source.indexOf('await productionTempCreateModel.lockMachineCapacityKeys',worker);
 const parent=source.indexOf('SELECT * FROM production_reports WHERE id=? FOR UPDATE',machine);
 assert.ok(worker>=0&&worker<machine&&machine<parent);
 assert.match(source,/excludeApprovedReportId:Number\(reportId\)/);
 assert.match(source,/!expectedUpdatedAt\|\|!Number.isFinite\(Date.parse\(expectedUpdatedAt\)\)/);
 assert.match(source,/UPDATE production_report_machine_lines SET machine_time_hours=\?,maximum_output=\?/);
});
