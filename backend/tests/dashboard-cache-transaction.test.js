'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {dashboardSummaryCache:cache,createDashboardSummaryCache}=require('../services/dashboardSummaryCache');
const {withApprovedReportTransaction}=require('../services/approvedReportTransaction');
const key='dashboard:admin:1:1:2026-12-01:2026-12-01:products:top:summary';
function fixture({commitError}={}){
 const calls=[];const connection={beginTransaction:async()=>calls.push('begin'),commit:async()=>{calls.push('commit');if(commitError)throw commitError;},rollback:async()=>calls.push('rollback'),release:async()=>calls.push('release'),destroy:async()=>calls.push('destroy')};
 return {calls,db:{promise:()=>({getConnection:async()=>connection})}};
}
test('warm HIT then committed mutation invalidates immediately and new data can be cached',async()=>{
 cache.invalidate();cache.publish(key,{hours:4},cache.generation());assert.deepEqual(cache.get(key),{hours:4});
 const {db,calls}=fixture();const generation=cache.generation();
 await withApprovedReportTransaction(db,1,async()=>{assert.deepEqual(cache.get(key),{hours:4});return 3;},{invalidateDashboard:true});
 assert.deepEqual(calls,['begin','commit','release']);assert.equal(cache.generation(),generation+1);assert.equal(cache.get(key),undefined);
 assert.equal(cache.publish(key,{hours:3},cache.generation()),true);assert.deepEqual(cache.get(key),{hours:3});
});
test('rollback and version conflict preserve warm cache and generation',async()=>{
 cache.invalidate();cache.publish(key,{hours:4},cache.generation());const generation=cache.generation();
 for(const error of [new Error('write failed'),Object.assign(new Error('conflict'),{status:409,code:'REPORT_VERSION_CONFLICT'})]){
  const {db,calls}=fixture();await assert.rejects(withApprovedReportTransaction(db,1,async()=>{throw error;},{invalidateDashboard:true}),e=>e===error);
  assert.deepEqual(calls,['begin','rollback','release']);assert.equal(cache.generation(),generation);assert.deepEqual(cache.get(key),{hours:4});
 }
});
test('concurrent old read cannot repopulate after commit; separate role/user keys and isolate instances',async()=>{
 cache.invalidate();const generation=cache.generation();let finish;const gate=new Promise(resolve=>{finish=resolve;});
 const oldRead=(async()=>{await gate;return cache.publish(key,{hours:4},generation);})();
 const {db}=fixture();await withApprovedReportTransaction(db,1,async()=>3,{invalidateDashboard:true});
 cache.publish(key,{hours:3},cache.generation());finish();assert.equal(await oldRead,false);assert.deepEqual(cache.get(key),{hours:3});
 const manager=key.replace('admin:1','manager:2');assert.equal(cache.get(manager),undefined);cache.publish(manager,{hours:1},cache.generation());assert.deepEqual(cache.get(key),{hours:3});
 const other=createDashboardSummaryCache();other.publish(key,{hours:4},other.generation());cache.invalidate();assert.deepEqual(other.get(key),{hours:4});
});
test('read-only transaction and rejected COMMIT do not publish invalidation',async()=>{
 cache.invalidate();cache.publish(key,{hours:4},cache.generation());const generation=cache.generation();
 await withApprovedReportTransaction(fixture().db,1,async()=>null);
 await assert.rejects(withApprovedReportTransaction(fixture({commitError:new Error('lost commit acknowledgement')}).db,1,async()=>null,{invalidateDashboard:true}),e=>e.commitOutcomeUnknown===true);
 assert.equal(cache.generation(),generation);assert.deepEqual(cache.get(key),{hours:4});
});
