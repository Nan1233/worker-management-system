'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {validateMasterData}=require('../services/reportBusinessValidationService');
const input={workerId:9,processId:3,machineNo:'',productName:'P1',workDate:'2026-12-01',operationMode:'MANUAL',allowEmptyMachine:true,ttOk:10,actualOutput:10,resolvedStandardSnapshot:{processId:3,productCode:'P1',workDate:'2026-12-01',operationMode:'MANUAL',workType:null,value:{standardOutput:100,standardVersionId:17,machineStandardId:null,productStandardId:5}}};
async function run(patch={}, options={}){
 const calls=[];
 const result=await validateMasterData({...input,...patch},{query:async(sql,params)=>{
  calls.push({sql,params});
  if(sql.includes('FROM worker_processes'))return options.unassigned?[]:[{assigned:1}];
  if(sql.includes('FROM product_standards ps'))return options.missing?[]:[{id:5,product_code:'P1',standard_output:100,process_code:'DO',has_machine_specific_standard:0}];
  if(sql.includes('SELECT process_code FROM processes'))return [{process_code:options.processCode||'DO'}];
  throw Error('Unexpected query: '+sql);
 }});
 return {result,calls,processQueries:calls.filter(x=>x.sql.includes('SELECT process_code FROM processes')).length};
}
test('valid product JOIN reuses process and preserves snapshot with one fewer query',async()=>{
 const a=await run();assert.equal(a.result.valid,true);assert.equal(a.result.processCode,'DO');assert.equal(a.result.productCode,'P1');assert.equal(a.result.standardOutput,100);assert.equal(a.result.standardVersionId,17);assert.equal(a.result.productStandardId,5);assert.equal(a.result.machineStandardId,null);assert.equal(a.processQueries,0);assert.equal(a.calls.length,2);
 const b=await run({knownProcessCode:'DO'});assert.deepEqual(a.result,b.result);assert.equal(b.calls.length,2);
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
 const a=await run({actualOutput:99},{unassigned:true});assert.equal(a.result.valid,false);assert.ok(a.result.errors.process_id);assert.ok(a.result.errors.actual_output);assert.equal(a.calls.length,2);
 const b=await run({actualOutput:99,knownProcessCode:'DO'},{unassigned:true});assert.deepEqual(a.result,b.result);
 console.log('TASK16_MASTER_VALIDATION_QUERY_REUSE_PASS');
});
