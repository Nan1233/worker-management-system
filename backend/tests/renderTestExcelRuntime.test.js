'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {validateRenderTestExcelRuntime}=require('../config/renderTestExcelRuntime.cjs');
const base={KTC_RENDER_EXCEL_TEST_SERVICE:'true',KTC_ENVIRONMENT:'test',NODE_ENV:'test',DB_NAME:'worker_management_test',KTC_EXCEL_PROXY_ENABLED:'true',RENDER_SERVICE_ID:'srv-test-fixture',KTC_RENDER_EXCEL_TEST_SERVICE_ID:'srv-test-fixture',DB_HOST:'test-db.invalid',DB_USER:'test-user',RENDER_EXTERNAL_HOSTNAME:'ktc-excel-test.onrender.com',KTC_EXCEL_TEST_RENDER_HOST:'ktc-excel-test.onrender.com',KTC_EXCEL_RENDER_ALLOWED_HOST:'ktc-excel-test.onrender.com',JWT_SECRET:'a'.repeat(48),KTC_EXCEL_PROXY_SHARED_SECRET:'b'.repeat(48),DB_PASSWORD:'p',KTC_EXCEL_REPLAY_REDIS_REST_URL:'https://ktc-test.upstash.io',KTC_EXCEL_REPLAY_REDIS_REST_TOKEN:'c'.repeat(48),KTC_EXCEL_REPLAY_REDIS_HOST:'ktc-test.upstash.io'};
test('Render TEST isolated identity accepts only explicit matching contract',()=>{
 assert.deepEqual(validateRenderTestExcelRuntime(base),{enabled:true,environment:'test'});
 for(const patch of [{KTC_RENDER_EXCEL_TEST_SERVICE:''},{RENDER_SERVICE_ID:''},{KTC_RENDER_EXCEL_TEST_SERVICE_ID:'srv-main'},{DB_HOST:''},{DB_USER:''},{NODE_ENV:'production'},{DB_NAME:'worker_management'},{RENDER_EXTERNAL_HOSTNAME:'worker-management-system-2-5jqv.onrender.com'},{KTC_EXCEL_MAIN_RENDER_HOST:'ktc-excel-test.onrender.com'},{KTC_EXCEL_PROXY_SHARED_SECRET:''},{KTC_EXCEL_REPLAY_REDIS_REST_TOKEN:''},{KTC_TEST_STARTUP_MIGRATION:'true'},{KTC_EXCEL_PROXY_ENABLED:'false'}])
 assert.throws(()=>validateRenderTestExcelRuntime({...base,...patch}),{code:'RENDER_TEST_EXCEL_IDENTITY_INVALID'});
});
test('Render TEST blueprint is manual and never changes MAIN blueprint',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const blueprint=fs.readFileSync(path.join(__dirname,'../render-excel-test.yaml'),'utf8');
 assert.match(blueprint,/autoDeploy: false/);
 assert.match(blueprint,/sync: false/);
 assert.match(blueprint,/renderTestExcelStartup\.cjs/);
});

test('Render TEST runtime fails closed on invalid DB URL and absent hostname',()=>{
 assert.throws(()=>validateRenderTestExcelRuntime({...base,TIDB_DATABASE_URL:'mysql://u:p@db/worker_management'}),{code:'RENDER_TEST_EXCEL_IDENTITY_INVALID'});
 assert.throws(()=>validateRenderTestExcelRuntime({...base,RENDER_EXTERNAL_HOSTNAME:''}),{code:'RENDER_TEST_EXCEL_IDENTITY_INVALID'});
 assert.throws(()=>validateRenderTestExcelRuntime({...base,KTC_EXCEL_REPLAY_REDIS_REST_URL:''}),{code:'RENDER_TEST_EXCEL_IDENTITY_INVALID'});
});

test('Render TEST rejects all database URL override aliases even when DB_NAME is correct',()=>{
 for(const key of ['TIDB_DATABASE_URL','TIDB_URL','DATABASE_URL','DB_URL']){
  assert.throws(()=>validateRenderTestExcelRuntime({...base,[key]:'mysql://u:p@main-db/worker_management_test'}),{code:'RENDER_TEST_EXCEL_IDENTITY_INVALID'});
 }
});
