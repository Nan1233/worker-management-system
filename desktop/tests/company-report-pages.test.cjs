'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {collectReportPages}=require('../electron/companyReportPages.cjs');
const options={snapshotId:'s1',processCode:'GC',yearMonth:'2026-12',expectedCount:5201};
function fixture(o, mutate=x=>x){
 return async ({afterId,limit})=>{
  const end=Math.min(afterId+limit,o.expectedCount);
  return mutate({snapshotId:o.snapshotId,processCode:o.processCode,yearMonth:o.yearMonth,totalCount:o.expectedCount,reports:Array.from({length:end-afterId},(_,i)=>({id:afterId+i+1,process_code:o.processCode,work_date:o.yearMonth+'-01',status:'approved'})),hasMore:end<o.expectedCount,nextCursor:end<o.expectedCount?end:null},afterId);
 };
}
test('collects 5201 reports in bounded pages',async()=>{let calls=0;const f=fixture(options);const rows=await collectReportPages({...options,fetchPage:async p=>{calls++;return f(p)}});assert.equal(rows.length,5201);assert.equal(calls,11);});
test('empty snapshot',async()=>{const o={...options,expectedCount:0};assert.deepEqual(await collectReportPages({...o,fetchPage:fixture(o)}),[]);});
for(const [name,mutate] of [
 ['snapshot change',(p,c)=>c?{...p,snapshotId:'s2'}:p],
 ['duplicate ID',(p,c)=>{if(c)p.reports[0].id=c;return p;}],
 ['wrong process',p=>{p.reports[0].process_code='MAI';return p;}],
 ['wrong month',p=>{p.reports[0].work_date='2026-11-01';return p;}],
 ['pending report',p=>{p.reports[0].status='pending';return p;}],
 ['truncation',p=>({...p,hasMore:false,nextCursor:null})],
 ['stalled cursor',p=>({...p,nextCursor:0})],
 ['count change',p=>({...p,totalCount:1})]
])test('rejects '+name,async()=>assert.rejects(collectReportPages({...options,fetchPage:fixture(options,mutate)})));
test('network failure propagates without partial success',async()=>assert.rejects(collectReportPages({...options,fetchPage:async p=>{if(p.afterId)throw Error('network');return fixture(options)(p)}}),/network/));
test('rejects unbounded page size',async()=>assert.rejects(collectReportPages({...options,pageSize:501,fetchPage:fixture(options)})));
