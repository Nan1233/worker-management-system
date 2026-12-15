'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {verdict}=require('../scripts/deviceSmoke.cjs');
const ready='[INFO] FRONTEND_DID_FINISH_LOAD\n[INFO] TRUSTED_FRONTEND_PAINTED';
test('artifact presence or window load alone cannot pass',()=>{
 assert.equal(verdict('',false,false),false);
 assert.throws(()=>verdict('[INFO] FRONTEND_DID_FINISH_LOAD',false,true),/Timed out/);
});
test('trusted paint plus load required; crash and exit override success',()=>{
 assert.equal(verdict(ready,false,false),true);
 assert.throws(()=>verdict(ready+'\nRENDER_PROCESS_GONE',false,false),/crash/);
 assert.throws(()=>verdict(ready,true,false),/exited/);
 assert.throws(()=>verdict('RENDERER_OFFLINE_PAGE',false,false),/failure/);
});
