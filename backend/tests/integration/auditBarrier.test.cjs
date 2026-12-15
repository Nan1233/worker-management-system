'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAuditBarrier } = require('./auditBarrier.cjs');

const expected = {requestId:'req-1',entityType:'temp_report',entityId:11,action:'UPDATE',status:200};
const row = (requestId='req-1', extra={}) => ({entity_type:'temp_report',entity_id:'11',action:'UPDATE',metadata_json:{request_id:requestId,status:200},...extra});
function fixture(batches) {
  let t=0, reads=0, pauses=0;
  const barrier=createAuditBarrier(async()=>batches[Math.min(reads++,batches.length-1)],{
    timeoutMs:30, intervalMs:10, now:()=>t, pause:async ms=>{t+=ms;pauses++;}
  });
  return {barrier, stats:()=>({t,reads,pauses})};
}
test('audit barrier waits for delayed audit, ignores unrelated request, stops immediately',async()=>{
  const f=fixture([[row('other')],[row('other'),row()]]);
  assert.deepEqual(await f.barrier.wait(expected),row());
  assert.deepEqual(f.stats(),{t:10,reads:2,pauses:1});
});
test('audit barrier rejects missing audit at deadline, even with unrelated request',async()=>{
  const f=fixture([[row('other')]]);
  await assert.rejects(f.barrier.wait(expected),/Missing HTTP audit at deadline/);
  assert.equal(f.stats().t,30);
});
test('audit barrier rejects duplicates immediately and on final verification',async()=>{
  const f=fixture([[row()],[row(),row()]]);
  await f.barrier.wait(expected);
  await assert.rejects(f.barrier.assertPresent(expected),/Duplicate HTTP audit/);
  await assert.rejects(f.barrier.wait(expected),/Duplicate HTTP audit/);
});
test('audit barrier rejects mismatched entity, action and status and checks denied requests',async()=>{
  for(const mismatch of [{entity_id:'12'},{entity_type:'production_report'},{action:'CREATE'},{metadata_json:{request_id:'req-1',status:201}}]){
    const f=fixture([[row('req-1',mismatch)]]);
    await assert.rejects(f.barrier.wait(expected),/Unexpected HTTP audit/);
  }
  await fixture([[row('other')]]).barrier.assertAbsent(expected);
  await assert.rejects(fixture([[row()]]).barrier.assertAbsent(expected),/Rejected mutation wrote HTTP audit/);
});
