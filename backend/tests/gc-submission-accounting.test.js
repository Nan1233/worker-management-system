'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {prepareGcWorkerGroup,gcGroupMetadata,createWorkerGroup}=require('../services/gcSubmissionAccounting');
const {netHours}=require('../models/gcAccountingModel');
const data={worker_id:1,process_id:1,work_date:'2026-12-13',shift:'A',total_time:14,actual_time:0,deduction_time:1.5};
test('independent group hours never inferred from legacy machine fields',()=>{
 const legacy=prepareGcWorkerGroup(data,'r');
 assert.equal(legacy.workerTotalHours,null);assert.equal(legacy.workerDeductionHours,null);
 const explicit=prepareGcWorkerGroup({...data,worker_total_hours:8,worker_deduction_hours:.5},'r');
 assert.equal(netHours(explicit.workerTotalHours,explicit.workerDeductionHours),7.5);
 assert.equal(netHours(8,1)+netHours(6,.5),12.5);
 assert.equal(prepareGcWorkerGroup({...data,worker_total_hours:0,worker_deduction_hours:0},'r').workerTotalHours,0);
 assert.throws(()=>prepareGcWorkerGroup({...data,worker_total_hours:1,worker_deduction_hours:2},'r'));
});
test('one group insert for one or multiple machine reports',async()=>{
 for(const count of [1,2,4]){
  const calls=[],connection={query:async(sql,args)=>{calls.push({sql,args});return [{affectedRows:1,insertId:0},[]]}};
  await createWorkerGroup(connection,prepareGcWorkerGroup({...data,worker_total_hours:8,worker_deduction_hours:.5},'r'));
  const children=Array.from({length:count},(_,index)=>gcGroupMetadata('r',count,index));
  assert.equal(calls.length,1);assert.equal(children.every(c=>c.gc_group_request_id==='r'),true);
  assert.equal(children.some(c=>Object.hasOwn(c,'worker_total_hours')),false);
 }
});
test('submission group write is after retry and before report audit and commit',()=>{
 const s=require('node:fs').readFileSync(require('node:path').join(__dirname,'../services/productionTempSubmissionService.js'),'utf8');
 const start=s.indexOf('await beginReadCommittedTransaction(parentConnection)');
 const retry=s.indexOf('if (race)',start),group=s.indexOf('await createWorkerGroup(parentConnection,gcWorkerGroup)',retry);
 const write=s.indexOf('await createModel.createMany',group),audit=s.indexOf('createAuditAfterChildrenBatch({',write),commit=s.indexOf('await commit(parentConnection)',audit);
 assert.ok(start>=0&&start<retry&&retry<group&&group<write&&write<audit&&audit<commit);
 assert.match(s.slice(commit),/await rollbackOrThrow\(parentConnection, error\)/);
});

test.after(async()=>{await require('../config/db').closePool();});
