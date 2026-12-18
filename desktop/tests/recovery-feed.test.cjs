const test=require('node:test');
const assert=require('node:assert/strict');
const {resolveDistributionFeed:r}=require('../electron/updateChannel.cjs');
const f={test:'example/test-feed',production:'example/main-feed'};
test('TEST beta',()=>assert.equal(r('test','beta',f).repo,'test-feed'));
test('MAIN latest',()=>assert.equal(r('production','latest',f).repo,'main-feed'));
test('cross channel',()=>{assert.throws(()=>r('test','latest',f));assert.throws(()=>r('production','beta',f));});
test('legacy and shared',()=>{assert.throws(()=>r('test','beta',{...f,test:'Nan1233/worker-management-system'}));assert.throws(()=>r('test','beta',{...f,test:f.production}));});
test('missing and malformed',()=>{assert.throws(()=>r('test','beta',{}));assert.throws(()=>r('test','beta',{...f,test:'example/..'}));});
