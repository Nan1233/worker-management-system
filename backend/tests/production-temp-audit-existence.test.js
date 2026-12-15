'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'../services/productionTempSubmissionAuditService.js'),'utf8');
async function run({ populated=false, flags=true, caller=true, fail=false, prior=false, machineDefects=true, machineFlag=undefined, parentFlagOverrides={}, precompute=false }={}) {
  const calls=[], writes=[], rollback=[];
  const connection={release(){calls.push('release')}};
  const parent={id:42,worker_id:7,tt_ok:10,_ktc_audit_max_version:prior?1:0};
  if(flags) Object.assign(parent,{_ktc_has_defects:populated?'1':'0',_ktc_has_deductions:populated?1:0,_ktc_has_machine_lines:populated?1:0});
  Object.assign(parent,parentFlagOverrides);
  const details={
    production_temp_defects:[{temp_report_id:42,id:3,quantity:'2.00',defect_type_id:4,defect_code:'NG',defect_name:'NG'}],
    production_temp_deductions:[{temp_report_id:42,id:5,hours:'0.50',deduction_type_id:6}],
    production_temp_machine_lines:[{temp_report_id:42,id:8,sort_order:1,...(machineFlag===undefined?{}:{_ktc_has_machine_defects:machineFlag})}],
    production_temp_machine_defects:machineDefects?[{machine_line_id:8,id:9,quantity:'2.00'}]:[]
  };
  const shared={getConnection:async()=>connection,beginTransaction:async()=>calls.push('begin'),commit:async()=>calls.push('commit'),query:async(executor,sql,params)=>{
    assert.equal(executor,connection);calls.push(sql);
    if(sql.startsWith('SELECT t.*'))return [parent];
    if(sql.startsWith('INSERT')){if(fail&&sql.includes('report_action_logs'))throw Error('injected');writes.push([sql,params]);return {};}
    for(const [table,rows] of Object.entries(details))if(new RegExp('FROM '+table+'\\b').test(sql))return populated?rows:[];
    throw Error('Unexpected query: '+sql);
  }};
  const mod={exports:{}};
  vm.runInNewContext(source,{module:mod,require:()=>shared});
  const writer=mod.exports.createSubmissionAuditWriter(async()=>rollback.push(true));
  const input={tempIds:[42],audit:{userId:7},data:{process_id:3,work_date:'2026-12-01',shift:'A'},requestIds:['req'],logicalDuplicateKey:'key',connection:caller?connection:undefined};
  if(precompute)input.preparedAudit=mod.exports.prepareSubmissionAudit(input);
  const invoke=()=>writer(input);
  if(fail||prior)await assert.rejects(invoke);else await invoke();
  return {calls,writes,rollback,snapshot:writes.length?JSON.parse(writes[0][1][3]):null};
}
test('new empty report saves identical full audit with three fewer SQL reads',async()=>{
 const fast=await run(), fallback=await run({flags:false});
 assert.deepEqual(JSON.parse(JSON.stringify(fast.writes)),JSON.parse(JSON.stringify(fallback.writes)));
 assert.equal(fallback.calls.length-fast.calls.length,3);
 assert.deepEqual(fast.snapshot,{id:42,worker_id:7,tt_ok:10,defects:[],deductions:[],machine_lines:[]});
});
test('persisted children remain authoritative; snapshot preserves details and hides internal existence flags',async()=>{
 const fast=await run({populated:true}), fallback=await run({populated:true,flags:false});
 assert.deepEqual(fast.snapshot,fallback.snapshot);
 assert.equal(fast.snapshot.machine_lines[0].defects[0].quantity,'2.00');
 assert.equal(fast.snapshot.defects[0].quantity,'2.00');
 assert.equal(fast.snapshot.deductions[0].hours,'0.50');
});
test('audit transaction owner and caller error ownership remain unchanged',async()=>{
 const owned=await run({caller:false,fail:true});assert.equal(owned.rollback.length,1);assert.ok(owned.calls.includes('release'));assert.ok(!owned.calls.includes('commit'));
 const caller=await run({fail:true});assert.equal(caller.rollback.length,0);assert.ok(!caller.calls.includes('release'));assert.ok(!caller.calls.includes('commit'));
 const prior=await run({prior:true});assert.equal(prior.writes.length,0);
});


test('new machine report with no persisted machine defects avoids one read and preserves exact audit',async()=>{
 const fallback=await run({populated:true,machineDefects:false});
 for(const machineFlag of [0,'0']){
  const fast=await run({populated:true,machineDefects:false,machineFlag});
  assert.equal(fallback.calls.length-fast.calls.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(fast.writes)),JSON.parse(JSON.stringify(fallback.writes)));
  assert.deepEqual(fast.snapshot.machine_lines,[{temp_report_id:42,id:8,sort_order:1,defects:[]}]);
 }
 for(const machineFlag of [1,'1',null,'invalid',false]){
  const actual=await run({populated:true,machineFlag});
  assert.deepEqual(actual.snapshot,(await run({populated:true})).snapshot);
  assert.ok(actual.calls.some(sql=>sql.startsWith('SELECT * FROM production_temp_machine_defects')));
 }
 const owned=await run({populated:true,caller:false,machineDefects:false,machineFlag:0});
 assert.ok(owned.calls.some(sql=>sql.startsWith('SELECT * FROM production_temp_machine_defects')));
 assert.ok(owned.calls.includes('commit'));
 console.log('TASK16_MACHINE_AUDIT_EMPTY_DETAIL_READ_PASS');
});


test('invalid parent existence witnesses must not suppress persisted audit details',async()=>{
 const fallback=await run({populated:true,flags:false});
 for(const flag of [null,false,'',' ','invalid',undefined]){
  const actual=await run({populated:true,parentFlagOverrides:{_ktc_has_defects:flag,_ktc_has_deductions:flag,_ktc_has_machine_lines:flag}});
  assert.deepEqual(actual.snapshot,fallback.snapshot);
  for(const table of ['production_temp_defects','production_temp_deductions','production_temp_machine_lines']){
   assert.ok(actual.calls.some(sql=>sql.startsWith('SELECT')&&!sql.startsWith('SELECT t.*')&&sql.includes('FROM '+table+' ')),table);
  }
 }
 console.log('TASK16_AUDIT_INVALID_EXISTENCE_WITNESS_PASS');
});

 test('pre-BEGIN audit preparation preserves all persisted snapshot and audit bind values',async()=>{
 for(const populated of [false,true]){
  const baseline=await run({populated});const prepared=await run({populated,precompute:true});
  assert.deepEqual(JSON.parse(JSON.stringify(prepared.writes)),JSON.parse(JSON.stringify(baseline.writes)));
  assert.deepEqual(prepared.calls,baseline.calls);assert.deepEqual(prepared.snapshot,baseline.snapshot);
 }
 console.log('TASK16_PREPARED_AUDIT_PARITY_PASS');
 });
