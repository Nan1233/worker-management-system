'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
function fixture(rows){
 const calls=[],original=Module._load;
 const path=require.resolve('../models/productionTempCreateModel');
 const priorModel=require.cache[path];
 const dbPath=require.resolve('../config/db');
 const priorDb=require.cache[dbPath];
 delete require.cache[path];
 const executor={query(){throw Error('Unexpected DB query in candidate regression');},promise(){throw Error('Unexpected DB query in candidate regression');}};
 // Install a fail-closed stub at the canonical resolved DB path for all
 // transitive imports, including productionTempDetailWriteModel.
 require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:executor};
 Module._load=function(name,parent,...rest){
  if(name.startsWith('.')&&parent){
   const resolved=Module._resolveFilename(name,parent);
   if(resolved===dbPath)return executor;
  }
  if(parent?.filename===path){
   if(name==='../config/db')return executor;
   if(name==='../services/xlbvPersistence')return {prepareNew:()=>null};
   if(name==='./productionTempModelShared')return {query:async(db,sql,params)=>{assert.equal(db,executor);calls.push({sql,params});return rows;}};
   if(name==='./productionTempDetailWriteModel')return {}; // unrelated write-only exports, not exercised by duplicate reads
   if(name==='./productionTempDailyHoursPolicy')return {enforceDailyHoursLocked:async()=>{}};
  }
  return original.call(this,name,parent,...rest);
 };
 try{return {model:require(path),executor,calls};}finally{
  Module._load=original;
  if(priorModel)require.cache[path]=priorModel;else delete require.cache[path];
  if(priorDb)require.cache[dbPath]=priorDb;else delete require.cache[dbPath];
 }
}
const input={workerId:9,processId:3,workDate:'2026-12-01',shift:'A',machineNo:null,productName:'P1',logicalDuplicateKey:'a'.repeat(64)};
test('no duplicate uses one combined read, preserves scope and null identity',async()=>{
 const f=fixture([]);
 assert.deepEqual(await f.model.findSimilarTempReport({...input,includeApprovedCandidate:true},f.executor),{report:null,approvedCandidate:false});
 assert.equal(f.calls.length,1);assert.match(f.calls[0].sql,/UNION ALL/);assert.match(f.calls[0].sql,/source_temp_id=t.id/);assert.match(f.calls[0].sql,/a.status <> 'deleted'/);
 assert.deepEqual(f.calls[0].params,[9,3,'2026-12-01','A',input.logicalDuplicateKey,null,'P1',9,3,'2026-12-01','A']);
});
test('temp wins over approved candidate, strips internal flag, legacy shape unchanged',async()=>{
 const row={id:42,status:'pending',report_type:'temp'};
 const f=fixture([{_ktc_approved_candidate:1},{...row,_ktc_approved_candidate:0}]);
 assert.deepEqual(await f.model.findSimilarTempReport({...input,includeApprovedCandidate:true},f.executor),{report:row,approvedCandidate:false});
 const g=fixture([row]);assert.deepEqual(await g.model.findSimilarTempReport(input,g.executor),row);assert.doesNotMatch(g.calls[0].sql,/UNION ALL/);
});
test('approved sentinel requires original reconstruction, never becomes report',async()=>{
 const f=fixture([{id:null,_ktc_approved_candidate:1}]);
 assert.deepEqual(await f.model.findSimilarTempReport({...input,includeApprovedCandidate:true},f.executor),{report:null,approvedCandidate:true});
 console.log('TASK16_DUPLICATE_CANDIDATE_SINGLE_READ_PASS');
});

test('duplicate fixture restores loader and cache without loading real DB',()=>{
 const loader=Module._load;
 const dbPath=require.resolve('../config/db');
 const modelPath=require.resolve('../models/productionTempCreateModel');
 const dbBefore=require.cache[dbPath], modelBefore=require.cache[modelPath];
 fixture([]);
 assert.equal(Module._load,loader);
 assert.equal(require.cache[dbPath],dbBefore);
 assert.equal(require.cache[modelPath],modelBefore);
 assert.equal(dbBefore,undefined,'isolated test must never initialize the actual DB module');
});
