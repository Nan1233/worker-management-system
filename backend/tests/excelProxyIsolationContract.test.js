'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveTarget, sign, verify, newNonce } = require('../services/excelProxyIsolationContract');
const env = {
  KTC_ENVIRONMENT:'test', DB_NAME:'worker_management_test', KTC_EXCEL_PROXY_ENABLED:'true',
  KTC_RENDER_API_BASE_URL:'https://ktc-excel-test.onrender.com/api',
  KTC_EXCEL_RENDER_ALLOWED_HOST:'ktc-excel-test.onrender.com',
  KTC_EXCEL_PROXY_SHARED_SECRET:'a'.repeat(48),
};
const path='/reports/export-excel/process/render-proxy';
test('explicit target and proxy enablement required',()=>{
 assert.equal(resolveTarget(env),'https://ktc-excel-test.onrender.com/api');
 for(const patch of [{KTC_RENDER_API_BASE_URL:''},{KTC_EXCEL_PROXY_ENABLED:'false'},{KTC_EXCEL_PROXY_SHARED_SECRET:''}])
   assert.throws(()=>resolveTarget({...env,...patch}));
});
test('TEST refuses production and historical shared Render destination',()=>{
 for(const host of ['ktc-excel-prod.onrender.com','worker-management-system-2-5jqv.onrender.com'])
  assert.throws(()=>resolveTarget({...env,KTC_RENDER_API_BASE_URL:'https://'+host+'/api',KTC_EXCEL_RENDER_ALLOWED_HOST:host}));
});
test('invalid URL and cross-environment DB fail closed',()=>{
 for(const url of ['http://ktc-excel-test.onrender.com/api','https://u:p@ktc-excel-test.onrender.com/api','https://other-test.onrender.com/api'])
  assert.throws(()=>resolveTarget({...env,KTC_RENDER_API_BASE_URL:url}));
 assert.throws(()=>resolveTarget({...env,DB_NAME:'worker_management'}));
});
test('signature binds body, nonce, route and time; replay rejected',()=>{
 const stamp=String(Date.now()), nonce=newNonce(), body={date:'2026-12-21',processId:2};
 const sig=sign('POST',path,JSON.stringify(body),stamp,nonce,env);
 const req={method:'POST',body,get(k){return {'X-KTC-Excel-Timestamp':stamp,'X-KTC-Excel-Nonce':nonce,'X-KTC-Excel-Signature':sig}[k]}};
 const cache=new Map();
 assert.equal(verify(req,path,env,Number(stamp),cache),true);
 assert.throws(()=>verify(req,path,env,Number(stamp),cache),{code:'EXCEL_PROXY_REPLAY_REJECTED'});
 assert.throws(()=>verify({...req,body:{...body,processId:3}},path,env,Number(stamp),new Map()));
 assert.throws(()=>verify(req,path,env,Number(stamp)+61000,new Map()));
 assert.throws(()=>verify(req,'/reports/export-excel/render-proxy',env,Number(stamp),new Map()));
});
test('untrusted marker is not authentication',()=>{
 const req={method:'POST',body:{},get(k){return k==='X-KTC-Excel-Proxy'?'1':''}};
 assert.throws(()=>verify(req,'/reports/export-excel/render-proxy',env));
});
test('production rejects TEST DB and TEST hostname',()=>{
 assert.throws(()=>resolveTarget({...env,KTC_ENVIRONMENT:'production'}));
});
