'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
test('advisory lock cleanup discards uncertain sessions without masking successful work',async()=>{
 const target=require.resolve('../services/productionSubmissionLockService');
 const saved=require.cache[target], original=Module._load;
 const old=globalThis.__KTC_CLOUDFLARE_WORKER;
 globalThis.__KTC_CLOUDFLARE_WORKER=false;
 let mode='ok',released=0,destroyed=0;
 const connection={release:async()=>{released++},destroy:async()=>{destroyed++}};
 let service;
 try {
  delete require.cache[target];
  Module._load=function(request,parent,...rest){
   if(request==='../models/productionTempModelShared')return {getConnection:async()=>connection,query:async(_conn,sql)=>{
    if(sql.includes('GET_LOCK')){if(mode==='acquire-error')throw Error('network');return [{acquired:1}]}
    if(mode==='release-error')throw Error('network');
    return [{released:mode==='release-null'?null:1}];
   }};
   return original.call(this,request,parent,...rest);
  };
  service=require(target);
 } finally {Module._load=original;if(saved)require.cache[target]=saved;else delete require.cache[target];}
 try {
  for(const next of ['ok','release-error','release-null']){
   mode=next;assert.equal(await service.withDistributedSubmissionLock({worker_id:1},[],async()=>42),42);
  }
  mode='acquire-error';await assert.rejects(service.withDistributedSubmissionLock({worker_id:1},[],async()=>42),/network/);
  assert.equal(released,1);assert.equal(destroyed,3);
 } finally {globalThis.__KTC_CLOUDFLARE_WORKER=old;}
});
