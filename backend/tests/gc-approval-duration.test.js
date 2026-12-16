'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../models/productionTempApprovalModel.js'),'utf8');
const {validateMachineWorkerCapacityLocked}=require('../domain/factoryMachineRuleService');
const item={id:9,process_id:1,process_code:'GC',operation_mode:'MACHINE',worker_id:1,work_date:'2026-12-13',shift:'A'};
const line={machine_id:10,machine_code:'M10',product_code:'P1',machine_event_id:42,machine_time_hours:6,deduction_time_hours:1};
const start=source.indexOf('const isGcMachineApproval='),end=source.indexOf('\nmodule.exports = {',start);
const load=context=>vm.runInNewContext(source.slice(start,end)+'\n({lockGcApprovalBatch,checkGcApprovalCapacity})',context);
test('GC approval locks worker and machine scopes then validates without clocks and excludes own pending row',async()=>{
 const calls=[],connection={query:async sql=>[sql.includes('FROM machines')?[{machine_code:'M10',max_workers_per_machine:1}]:[]]};
 const {lockGcApprovalBatch,checkGcApprovalCapacity}=load({
  toDateKey:v=>v,getTempMachineLines:async()=>[line],
  query:async(executor,sql)=>{assert.equal(executor,connection);calls.push(sql);return [];},
  require:name=>name.includes('CreateModel')?{lockMachineCapacityKeys:async(...args)=>{assert.equal(args[4],connection);calls.push('scope');}}:{validateMachineWorkerCapacityLocked:async args=>{assert.equal(args.excludeTempReportId,9);assert.equal(args.executor,connection);calls.push('capacity');return validateMachineWorkerCapacityLocked(args);}}
 });
 const cache=new Map();await lockGcApprovalBatch(connection,[item],cache);await checkGcApprovalCapacity(connection,item,cache.get(9));
 assert.match(calls[0],/workers.*FOR UPDATE/);assert.match(calls[1],/machines.*FOR UPDATE/);assert.equal(calls[2],'scope');assert.equal(calls.at(-1),'capacity');
});
test('GC approval rejects occupied duration overflow and duplicate counterpart',async()=>{
 const connection={query:async sql=>[sql.includes('FROM machines')?[{machine_code:'M10',max_workers_per_machine:1}]:sql.includes('production_reports_temp')?[]:[{...line,machine_time_hours:7,worker_id:2,source:'approved',line_id:3}]]};
 const context={toDateKey:v=>v,query:async()=>[],require:()=>({validateMachineWorkerCapacityLocked}),createReviewTransitionConflictError:()=>Object.assign(Error('duplicate'),{code:'APPROVAL_SELECTION_STALE'})};
 await assert.rejects(()=>load(context).checkGcApprovalCapacity(connection,item,[line]),{code:'MACHINE_WORKER_LIMIT_EXCEEDED'});
 await assert.rejects(()=>load({...context,query:async()=>[{id:55}]}).checkGcApprovalCapacity(connection,item,[line]),{code:'APPROVAL_SELECTION_STALE'});
});
test('approval copy preserves explicit event identity and optional historical clocks',()=>{
 const a=source.indexOf('function buildApprovedMachineLineValues('),b=source.indexOf('\n}',a)+2;
 const build=vm.runInNewContext(source.slice(a,b)+'\nbuildApprovedMachineLineValues',{storedStandardSource:v=>v,serializeExtraData:v=>v});
 const saved=build([line],55);assert.equal(saved[1],42);assert.equal(saved[4],null);assert.equal(saved[5],null);assert.equal(saved[10],6);assert.equal(saved[17],1);
 const historic=build([{...line,participation_start_at:'2026-12-13 08:00:00',participation_end_at:'2026-12-13 14:00:00'}],55);
 assert.equal(historic[4],'2026-12-13 08:00:00');assert.equal(historic[5],'2026-12-13 14:00:00');
});
test('approval capacity precedes copy and pending transition precedes next batch member and commit',()=>{
 const lock=source.indexOf('await lockGcApprovalBatch(connection,rows,tempLinesCache)');
 const check=source.indexOf('await checkGcApprovalCapacity(connection,item',lock);
 const insert=source.indexOf('await query(connection, parentInsertSql',check);
 const copy=source.indexOf('await copyMachineLinesToApproved(',insert);
 const transition=source.indexOf('assertApprovedTempTransition(statusUpdate, item)',copy);
 const commit=source.indexOf('await commit(connection)',transition);
 assert.ok(lock>=0&&lock<check&&check<insert&&insert<copy&&copy<transition&&transition<commit);
});
