'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
test('review cleanup awaits release and attempts discard without masking transaction result',async()=>{
 const source=fs.readFileSync(require('node:path').resolve(__dirname,'../models/productionTempApprovalModel.js'),'utf8');
 const start=source.indexOf('async function releaseReviewConnection('),end=source.indexOf('async function rollbackReviewTransaction(',start);
 assert.ok(start>=0&&end>start);
 const release=vm.runInNewContext(source.slice(start,end)+';releaseReviewConnection',{console:{error(){}},discardConnection:require('../services/unsafeConnectionDiscard').discardConnection});
 const events=[];
 await release({release:async()=>{await Promise.resolve();events.push('release');throw Error('failed')},destroy:async()=>{events.push('destroy');throw Error('failed')}});
 assert.deepEqual(events,['release','destroy']);
 await release({__ktcReviewUnsafe:true,release:async()=>events.push('unsafe-release'),destroy:async()=>events.push('unsafe-destroy')});
 assert.deepEqual(events,['release','destroy','unsafe-destroy']);
});

test('unsafe discard is attempted only once even after failure',async()=>{const {discardConnection}=require('../services/unsafeConnectionDiscard');let calls=0;const conn={destroy:async()=>{calls++;throw Error('failed')}};assert.deepEqual(await Promise.all([discardConnection(conn),discardConnection(conn)]),[false,false]);assert.equal(calls,1);});
