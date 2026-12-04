'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fetchCompleteCompanyData}=require('../electron/segmentedCompanyExport.cjs');
const date='2026-12-01',codes=['GC','MAI'];
const limit=()=>Object.assign(Error('limit'),{apiCode:'EXCEL_MONTH_LIMIT'});
function part(code,n=1){return {yearMonth:'2026-12',partialProcessData:true,selectedProcessCodes:[code],processes:{[code]:{reports:[{id:n}],deductionTypes:[],defectTypes:[]}},diagnostics:{[code]:{reports:1}},formulaSettings:{GLOBAL:{version_no:1}}};}
test('normal full export uses one request',async()=>{let calls=0;const full={partialProcessData:false};assert.equal(await fetchCompleteCompanyData({date,codes,fetchData:async()=>{calls++;return full;}}),full);assert.equal(calls,1);});
test('aggregate limit downloads and revalidates each process sequentially',async()=>{const calls=[];const result=await fetchCompleteCompanyData({date,codes,fetchData:async(d,c,f)=>{calls.push([c,f]);if(!c)throw limit();assert.equal(f,true);return part(c[0]);}});assert.equal(result.partialProcessData,false);assert.equal(result.expectedFileCount,3);assert.deepEqual(Object.keys(result.processes),codes);assert.equal(calls.length,5);});
test('authorization failure cannot trigger segmentation',async()=>{let calls=0;await assert.rejects(fetchCompleteCompanyData({date,codes,fetchData:async()=>{calls++;throw Object.assign(Error('forbidden'),{apiCode:'PROCESS_SCOPE_FORBIDDEN'});}}),/forbidden/);assert.equal(calls,1);});
test('changed report aborts before workbook creation',async()=>{let n=0;await assert.rejects(fetchCompleteCompanyData({date,codes,fetchData:async(d,c)=>{if(!c)throw limit();return part(c[0],++n>2?2:1);}}),e=>e.code==='COMPANY_DATA_CHANGED');});
test('incomplete or wrong process result is rejected',async()=>{await assert.rejects(fetchCompleteCompanyData({date,codes,fetchData:async(d,c)=>{if(!c)throw limit();return part('DO');}}),/không đầy đủ/);});
test('single process exceeding its own limit is not silently omitted',async()=>{await assert.rejects(fetchCompleteCompanyData({date,codes,fetchData:async()=>{throw limit();}}),e=>e.apiCode==='EXCEL_MONTH_LIMIT');});
