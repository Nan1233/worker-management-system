'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
// All queries in this file are injected. Do not initialize a real DB pool in focused CI.
const dbPath=require.resolve('../config/db');
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{query(){throw Error('Unexpected real database query in Task16 unit regression');},promise(){throw Error('Unexpected real database query in Task16 unit regression');}}};
const {validateMasterData}=require('../services/reportBusinessValidationService');
const input={workerId:9,processId:3,machineNo:'',productName:'P1',workDate:'2026-12-01',operationMode:'MANUAL',allowEmptyMachine:true,ttOk:10,actualOutput:10,resolvedStandardSnapshot:{processId:3,productCode:'P1',workDate:'2026-12-01',operationMode:'MANUAL',workType:null,value:{standardOutput:100,standardVersionId:17,machineStandardId:null,productStandardId:5}}};
async function run(patch={}, options={}){
 const calls=[];
 const result=await validateMasterData({...input,...patch},{query:async(sql,params)=>{
  calls.push({sql,params});
  if(sql.includes('FROM product_standards ps'))return options.missing?[]:[{id:5,product_code:'P1',standard_output:100,process_code:'DO',has_machine_specific_standard:0,...(sql.includes('AS _ktc_assigned')&&!options.missingWitness?{_ktc_assigned:options.unassigned?0:1}:{})}];
  if(sql.includes('FROM worker_processes'))return options.unassigned?[]:[{assigned:1}];
  if(sql.includes('SELECT process_code FROM processes'))return [{process_code:options.processCode||'DO'}];
  throw Error('Unexpected query: '+sql);
 }});
 return {result,calls,processQueries:calls.filter(x=>x.sql.includes('SELECT process_code FROM processes')).length};
}
test('valid product JOIN reuses process and preserves snapshot with one fewer query',async()=>{
 const a=await run();assert.equal(a.result.valid,true);assert.equal(a.result.processCode,'DO');assert.equal(a.result.productCode,'P1');assert.equal(a.result.standardOutput,100);assert.equal(a.result.standardVersionId,17);assert.equal(a.result.productStandardId,5);assert.equal(a.result.machineStandardId,null);assert.equal(a.processQueries,0);assert.equal(a.calls.length,1);
 assert.match(a.calls[0].sql,/EXISTS\(SELECT 1 FROM worker_processes wp WHERE wp.worker_id=\? AND wp.process_id=ps.process_id\) AS _ktc_assigned/);assert.deepEqual(a.calls[0].params,[9,3,'P1']);
 const b=await run({knownProcessCode:'DO'});assert.deepEqual(a.result,b.result);assert.equal(b.calls.length,1);
});
test('missing product falls back to authoritative process and preserves error',async()=>{
 const a=await run({}, {missing:true});assert.equal(a.processQueries,1);assert.equal(a.calls.length,3);assert.equal(a.result.processCode,'DO');assert.equal(a.result.valid,false);assert.match(a.result.errors.product_name,/không tồn tại/);
 const b=await run({knownProcessCode:'DO'},{missing:true});assert.deepEqual(a.result,b.result);assert.equal(b.calls.length,2);
});
test('non-product report preserves zero standard and null product',async()=>{
 const a=await run({processId:30002,productName:'',nonProductWork:true},{processCode:'CVK',unassigned:true});assert.equal(a.result.valid,true);assert.equal(a.result.processCode,'CVK');assert.equal(a.result.productCode,null);assert.equal(a.result.standardOutput,0);assert.equal(a.processQueries,1);assert.equal(a.calls.length,2);
});
test('reuse validated machine preserves identity and resolves process only when needed',async()=>{
 const patch={machineNo:'M1',reuseValidatedMachine:{machineCode:'M1',productCode:'P1'}};
 const a=await run(patch);assert.equal(a.result.valid,true);assert.equal(a.result.machineCode,'M1');assert.equal(a.result.productCode,'P1');assert.equal(a.calls.length,2);assert.equal(a.processQueries,1);
 const b=await run({...patch,knownProcessCode:'DO'});assert.deepEqual(a.result,b.result);assert.equal(b.calls.length,1);
});
test('assignment and output violations remain unchanged',async()=>{
 const a=await run({actualOutput:99},{unassigned:true});assert.equal(a.result.valid,false);assert.ok(a.result.errors.process_id);assert.ok(a.result.errors.actual_output);assert.equal(a.calls.length,1);
 const b=await run({actualOutput:99,knownProcessCode:'DO'},{unassigned:true});assert.deepEqual(a.result,b.result);
 console.log('TASK16_MASTER_VALIDATION_QUERY_REUSE_PASS');
});

test('manual output ceiling avoids process acquisition only when identity is irrelevant',async()=>{
 const {getManualOutputCeilingViolation}=require('../services/manualOutputCeilingService');
 const body={process_id:3,product_name:'P1',work_date:'2026-12-01',operation_mode:'MANUAL',operation_type:'NORMAL',actual_time:1,tt_ok:201};
 let queries=0, lookups=0, snapshot;
 const deps={query:async()=>{queries++;return [[{process_code:'DO'}]];},resolve:async(input)=>{lookups++;assert.equal(input.workType,null);return {standardOutput:100,standardVersionId:17};},onResolvedStandard:value=>{snapshot=value;}};
 const fast=await getManualOutputCeilingViolation(body,deps);assert.equal(fast.code,'OUTPUT_OVER_200_PERCENT');assert.equal(queries,0);assert.equal(lookups,1);assert.equal(snapshot.value.standardVersionId,17);
 const explicit=await getManualOutputCeilingViolation({...body,process_code:'DO'},deps);assert.deepEqual(explicit,fast);assert.equal(queries,0);
 await getManualOutputCeilingViolation({...body,operation_type:'CUT'},deps);assert.equal(queries,1);
 await getManualOutputCeilingViolation({...body,product_name:'KTCD'},deps);assert.equal(queries,2);
 const zero=await getManualOutputCeilingViolation({...body,process_id:1,product_name:'KTCD'},{query:async()=>[[{process_code:'GC'}]],resolve:async()=>{throw Error('zero standard must not resolve');}});assert.equal(zero,null);
 console.log('TASK16_MANUAL_CEILING_ACQUISITION_PASS');
});

test('historical lookup keeps legacy fallback, gap, conflict and snapshot distinct',async()=>{
 const {createStandardResolver}=require('../services/standardResolutionService');
 const version={id:17,process_id:3,product_code:'P1',standard_output:80,version_no:1,effective_from:'2026-12-01',effective_to:'2026-12-31',status:'active'};
 const product={product_standard_id:5,product_code:'P1',standard_output:100,work_type:'DO'};
 const args={processId:3,productCode:'P1',workDate:'2026-12-14',operationMode:'MANUAL'};
 async function fixture(rows,expectedError=null,snapshot=false){
  const calls=[];
  const resolver=createStandardResolver({cacheResults:false,query:async(sql,params)=>{
   calls.push(sql);
   if(sql.includes('FROM product_standards ps'))return [product];
   if(sql.includes('WHERE id=? AND process_id=?'))return [version];
   assert.match(sql,/history_witness/);assert.deepEqual(params,[3,'P1','2026-12-14','2026-12-14',3,'P1']);return rows;
  }});
  const promise=resolver.resolveStandard({...args,...(snapshot?{standardVersionId:17}:{})});
  if(expectedError){await assert.rejects(promise,{code:expectedError});assert.equal(calls.length,2);return;}
  const result=await promise;assert.equal(calls.length,2);return result;
 }
 const legacy=await fixture([]);assert.equal(legacy.standardOutput,100);assert.equal(legacy.standardVersionId,null);
 await fixture([{...version,history_witness:1}],'HISTORICAL_STANDARD_NOT_FOUND');
 const current=await fixture([{...version,history_witness:0},{...version,history_witness:1}]);assert.equal(current.standardVersionId,17);assert.equal(current.standardOutput,80);
 await fixture([{...version,history_witness:0},{...version,id:18,history_witness:0}],'STANDARD_EFFECTIVE_RANGE_CONFLICT');
 const snapshot=await fixture([],null,true);assert.equal(snapshot.standardVersionId,17);assert.equal(snapshot.standardOutput,80);
 console.log('TASK16_HISTORICAL_SINGLE_ACQUISITION_PASS');
});


test('Vietnam date formatter reuse preserves calendar boundaries and does not cache the day',()=>{
 const {getVietnamDateKey,toDateKey}=require('../utils/dateKey');
 const controller=require('../controllers/productionTempControllerUtils');
 const cases=[['2026-12-31T16:59:59.999Z','2026-12-31'],['2026-12-31T17:00:00.000Z','2027-01-01'],['2024-02-28T17:00:00.000Z','2024-02-29'],['2024-02-29T17:00:00.000Z','2024-03-01']];
 for(const [iso,expected] of [...cases,...cases.slice().reverse()])assert.equal(getVietnamDateKey(new Date(iso)),expected);
 const before=getVietnamDateKey();const actual=controller.getVietnamDateKey();const after=getVietnamDateKey();assert.ok(actual===before||actual===after);
 assert.throws(()=>getVietnamDateKey(new Date(NaN)),RangeError);
 assert.equal(toDateKey(new Date(NaN)),'');assert.equal(toDateKey('2026-12-31T17:00:00Z'),'2026-12-31');
 console.log('TASK16_VIETNAM_DATE_FORMATTER_REUSE_PASS');
});


test('live assignment witness reduces manual master reads without bypassing scope or fallback',async()=>{
 const fast=await run();const fallback=await run({}, {missingWitness:true});
 assert.deepEqual(fast.result,fallback.result);assert.equal(fast.calls.length,1);assert.equal(fallback.calls.length,2);
 const denied=await run({}, {unassigned:true});const deniedFallback=await run({}, {unassigned:true,missingWitness:true});
 assert.deepEqual(denied.result,deniedFallback.result);assert.equal(denied.result.valid,false);assert.ok(denied.result.errors.process_id);
 const missing=await run({}, {missing:true,unassigned:true});assert.equal(missing.result.valid,false);assert.ok(missing.result.errors.process_id);assert.ok(missing.result.errors.product_name);assert.equal(missing.calls.length,3);
 const skip=await run({skipWorkerProcessAssignment:true},{unassigned:true});assert.equal(skip.result.valid,true);assert.equal(skip.calls.length,1);assert.doesNotMatch(skip.calls[0].sql,/_ktc_assigned/);
 const machine=await run({machineNo:'M1',reuseValidatedMachine:{machineCode:'M1',productCode:'P1'}});assert.equal(machine.calls.length,2);assert.ok(machine.calls.every(c=>!c.sql.includes('_ktc_assigned')));
 console.log('TASK16_LIVE_ASSIGNMENT_PRODUCT_READ_PASS');
});


test('manual product standard reads share one autocommit lease with unchanged historical resolution and error release',async()=>{
 const {createStandardResolver,resolveManualStandardWithLease}=require('../services/standardResolutionService');
 const input={processId:3,productCode:'P1',workDate:'2026-12-14',operationMode:'MANUAL'};
 const product={product_standard_id:5,product_code:'P1',work_type:'DO',standard_output:100};
 const version={id:17,process_id:3,product_code:'P1',standard_output:80,version_no:1,effective_from:'2026-12-01',effective_to:'2026-12-31',status:'active'};
 for(const rows of [[],[{...version,history_witness:0}],[{...version,history_witness:1}],[{...version,history_witness:0},{...version,id:18,history_witness:0}]]){
  const legacyCalls=[],leasedCalls=[];let acquisitions=0,releases=0;
  const read=async(sql,params,calls)=>{calls.push({sql,params});return sql.includes('FROM product_standards ps')?[product]:rows;};
  const old=createStandardResolver({cacheResults:false,query:(sql,params)=>read(sql,params,legacyCalls)});
  const pool={getConnection:async()=>{acquisitions++;return {query:async(sql,params)=>[await read(sql,params,leasedCalls)],release(){releases++;}};}};
  const settle=async p=>{try{return {value:await p};}catch(e){return {code:e.code,message:e.message};}};
  assert.deepEqual(await settle(resolveManualStandardWithLease(input,pool)),await settle(old.resolveStandard(input)));
  assert.deepEqual(leasedCalls,legacyCalls);assert.equal(leasedCalls.length,2);assert.equal(acquisitions,1);assert.equal(releases,1);
 }
 let releases=0;await assert.rejects(resolveManualStandardWithLease(input,{getConnection:async()=>({query:async()=>{throw Error('read failed');},release(){releases++;}})}),/read failed/);assert.equal(releases,1);
 console.log('TASK16_MANUAL_STANDARD_SINGLE_LEASE_PASS');
});

test('indexed idempotency lookup keeps legacy fallback, full predicates and transaction executor',async()=>{
 const {createLookup,baseline,indexedSql}=require('../services/productionRequestLookup');
 let now=0, calls=[],missing=true;
 const executor={__ktcTransactionActive:true};
 const rows=[{id:7,client_request_id:'a',gc_group_request_id:'group'}];
 const lookup=createLookup({now:()=>now});
 const query=async(e,sql,params)=>{assert.equal(e,executor);calls.push({sql,params});if(sql===indexedSql&&missing)throw Object.assign(Error('missing index'),{errno:1176});return rows;};
 assert.deepEqual(await lookup(executor,query,9,'a'),rows);assert.deepEqual(calls.map(x=>x.sql),[indexedSql,baseline]);
 assert.deepEqual(calls[0].params,[9,'a',9,'a','a',9,'a','a']);
 calls=[];await lookup(executor,query,9,'a');assert.deepEqual(calls.map(x=>x.sql),[baseline]);
 now=60001;missing=false;calls=[];await lookup(executor,query,9,'a');assert.deepEqual(calls.map(x=>x.sql),[indexedSql]);
 assert.match(indexedSql,/UNION DISTINCT/);assert.match(indexedSql,/JSON_UNQUOTE\(JSON_EXTRACT\(extra_data, '\$\.gc_group_request_id'\)\)=\?/);
 for(const key of ['日本語','x'.repeat(121)]){calls=[];await lookup(executor,query,9,key);assert.deepEqual(calls,[{sql:baseline,params:[9,key,key,key]}]);}
 for(const errno of [1205,1213,1045,2013]){let n=0;await assert.rejects(lookup(executor,async()=>{n++;throw Object.assign(Error('failure'),{errno});},9,'a'),{errno});assert.equal(n,1);}
 console.log('TASK16B_INDEXED_LOOKUP_FALLBACK_PASS');
});


test('manual exact MAI/DO history batch retains legacy, gap, conflict and fallback',async()=>{
 const {createStandardResolver,resolveManualStandardWithLease}=require('../services/standardResolutionService');
 for(const pid of [2,3]){
 const input={processId:pid,productCode:'P1',workDate:'2026-12-14',operationMode:'MANUAL'};
 const p={product_standard_id:5,product_code:'P1',encoding_code:null,work_type:pid===2?'MAI':'DO',standard_output:100};
 const v={id:17,process_id:pid,product_code:'P1',standard_output:80,version_no:1,effective_from:'2026-12-01',effective_to:'2026-12-31',status:'active'};
 const flatten=(r,exists)=>({...p,history_id:r?.id??null,history_process_id:r?.process_id,history_product_code:r?.product_code,history_standard_output:r?.standard_output,history_version_no:r?.version_no,history_effective_from:r?.effective_from,history_effective_to:r?.effective_to,history_status:r?.status,history_exists:exists});
 const cases=[[[],[flatten(null,0)]],[[{...v,history_witness:1}],[flatten(null,1)]],[[v],[flatten(v,1)]],[[v,{...v,id:18}],[flatten(v,1),flatten({...v,id:18},1)]]];
 const settle=async promise=>{try{return {value:await promise};}catch(e){return {code:e.code,message:e.message,details:e.details};}};
 for(const [old,batch] of cases){let queries=0,releases=0;
 const legacy=createStandardResolver({cacheResults:false,query:async sql=>sql.includes('FROM product_standards ps')?[p]:old});
 const pool={getConnection:async()=>({query:async(sql,params)=>{queries++;assert.ok(sql.includes('LEFT JOIN product_standard_versions'));assert.deepEqual(params,[pid,'P1',pid,'P1',pid,'P1','2026-12-14','2026-12-14']);return [batch];},release(){releases++;}})};
 assert.deepEqual(await settle(resolveManualStandardWithLease(input,pool,{batchExactHistory:true})),await settle(legacy.resolveStandard(input)));assert.equal(queries,1);assert.equal(releases,1);
 }
 for(const batch of [[],[flatten(null,0),{...flatten(null,0),product_standard_id:6}],[{...flatten(null,0),product_code:'P1 '}],[{...flatten(null,0),history_exists:null}]]){let queries=0,releases=0;const pool={getConnection:async()=>({query:async sql=>{queries++;return [sql.includes('LEFT JOIN product_standard_versions')?batch:sql.includes('FROM product_standards ps')?[p]:[]];},release(){releases++;}})};const result=await resolveManualStandardWithLease(input,pool,{batchExactHistory:true});assert.equal(result.standardOutput,100);assert.equal(result.standardVersionId,null);assert.equal(queries,3);assert.equal(releases,1);}
 }
 console.log('TASK16_MANUAL_EXACT_HISTORY_BATCH_PASS');
});
