'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveTarget, sign, verify, verifySignature, claimNonce, replayStoreConfig, newNonce } = require('../services/excelProxyIsolationContract');
const env = {
 KTC_ENVIRONMENT:'test', DB_NAME:'worker_management_test', KTC_EXCEL_PROXY_ENABLED:'true',
 KTC_RENDER_API_BASE_URL:'https://ktc-excel-test.onrender.com/api',
 KTC_EXCEL_RENDER_ALLOWED_HOST:'ktc-excel-test.onrender.com',
 KTC_EXCEL_TEST_RENDER_HOST:'ktc-excel-test.onrender.com',
 KTC_EXCEL_PROXY_SHARED_SECRET:'a'.repeat(48),
 KTC_EXCEL_REPLAY_REDIS_REST_URL:'https://ktc-test.upstash.io',
 KTC_EXCEL_REPLAY_REDIS_HOST:'ktc-test.upstash.io',
 KTC_EXCEL_REPLAY_REDIS_REST_TOKEN:'b'.repeat(48),
};
const path='/reports/export-excel/process/render-proxy';
test('exact pinned hostname required; substring is insufficient',()=>{
 assert.equal(resolveTarget(env),'https://ktc-excel-test.onrender.com/api');
 for(const patch of [
  {KTC_EXCEL_TEST_RENDER_HOST:''},
  {KTC_EXCEL_TEST_RENDER_HOST:'ktc-other-test.onrender.com'},
  {KTC_EXCEL_RENDER_ALLOWED_HOST:'ktc-other-test.onrender.com'},
  {KTC_RENDER_API_BASE_URL:'https://ktc-other-test.onrender.com/api'},
  {KTC_EXCEL_PROXY_ENABLED:'false'},
  {KTC_RENDER_API_BASE_URL:'https://worker-management-system-2-5jqv.onrender.com/api'},
 ]) assert.throws(()=>resolveTarget({...env,...patch}));
});
test('production requires independent pinned MAIN hostname',()=>{
 const main={...env,KTC_ENVIRONMENT:'production',DB_NAME:'worker_management',
  KTC_RENDER_API_BASE_URL:'https://ktc-excel-prod.onrender.com/api',
  KTC_EXCEL_RENDER_ALLOWED_HOST:'ktc-excel-prod.onrender.com'};
 assert.throws(()=>resolveTarget(main));
 assert.equal(resolveTarget({...main,KTC_EXCEL_MAIN_RENDER_HOST:'ktc-excel-prod.onrender.com'}),'https://ktc-excel-prod.onrender.com/api');
});
test('signature verified before nonce store is called',async()=>{
 const stamp=String(Date.now()),nonce=newNonce(),body={processId:2,date:'2026-12-21'};
 const signature=sign('POST',path,JSON.stringify(body),stamp,nonce,env);
 const req={method:'POST',body,get(k){return {'X-KTC-Excel-Timestamp':stamp,'X-KTC-Excel-Nonce':nonce,'X-KTC-Excel-Signature':signature}[k]}};
 let count=0;
 const claim=async()=>{count++;return true};
 assert.equal(await verify(req,path,env,Number(stamp),claim),true);
 assert.equal(count,1);
 await assert.rejects(()=>verify({...req,body:{...body,processId:3}},path,env,Number(stamp),claim));
 assert.equal(count,1);
 await assert.rejects(()=>verify(req,path,env,Number(stamp)+61000,claim));
 assert.equal(count,1);
 assert.throws(()=>verifySignature(req,'/reports/export-excel/render-proxy',env,Number(stamp)));
});
test('atomic Redis SET NX EX rejects replay across instances',async()=>{
 const keys=new Set();
 const fakeFetch=async(url,opts)=>{
  assert.equal(url,'https://ktc-test.upstash.io');
  assert.equal(opts.redirect,'manual');
  const [command,key,value,nx,ex,ttl]=JSON.parse(opts.body);
  assert.deepEqual([command,value,nx,ex,ttl],['SET','1','NX','EX','120']);
  const fresh=!keys.has(key);keys.add(key);
  return {status:200,json:async()=>({result:fresh?'OK':null})};
 };
 assert.equal(await claimNonce('test','nonce-one',env,fakeFetch),true);
 await assert.rejects(()=>claimNonce('test','nonce-one',env,fakeFetch),{code:'EXCEL_PROXY_REPLAY_REJECTED'});
 assert.equal(await claimNonce('production','nonce-one',env,fakeFetch),true);
});
test('nonce store missing, redirect, timeout, invalid reply fail closed',async()=>{
 assert.throws(()=>replayStoreConfig({...env,KTC_EXCEL_REPLAY_REDIS_REST_URL:''}));
 await assert.rejects(()=>claimNonce('test','n',env,async()=>({status:302})));
 await assert.rejects(()=>claimNonce('test','n',env,async()=>{throw new Error('offline')}));
 await assert.rejects(()=>claimNonce('test','n',env,async()=>({status:200,json:async()=>({result:'UNKNOWN'})})));
});
test('proxy marker cannot authenticate',async()=>{
 const req={method:'POST',body:{},get:k=>k==='X-KTC-Excel-Proxy'?'1':''};
 await assert.rejects(()=>verify(req,path,env));
});

test('timestamp accepts a valid signed request and rejects non-digits',()=>{
 const stamp=String(Date.now()), nonce=newNonce(), body={processId:2};
 const signature=sign('POST',path,JSON.stringify(body),stamp,nonce,env);
 const req={method:'POST',body,get(k){return {'X-KTC-Excel-Timestamp':stamp,'X-KTC-Excel-Nonce':nonce,'X-KTC-Excel-Signature':signature}[k]}};
 assert.deepEqual(verifySignature(req,path,env,Number(stamp)),{environment:'test',nonce});
 const invalid={...req,get(k){return k==='X-KTC-Excel-Timestamp'?'x'.repeat(13):req.get(k)}};
 assert.throws(()=>verifySignature(invalid,path,env,Number(stamp)));
});
test('Redis REST origin accepts canonical URL and rejects unexpected paths',()=>{
 assert.equal(replayStoreConfig(env).origin,'https://ktc-test.upstash.io');
 assert.throws(()=>replayStoreConfig({...env,KTC_EXCEL_REPLAY_REDIS_REST_URL:'https://ktc-test.upstash.io/untrusted'}));
});
test('Render public export routes require signed proxy endpoint (source contract)',()=>{
 const fs=require('node:fs');
 const source=fs.readFileSync(require('node:path').join(__dirname,'../routes/reportExportRoutes.js'),'utf8');
 assert.match(source,/router\.post\('\/export-excel', rejectDirectRenderExcel,/);
 assert.match(source,/router\.post\('\/export-excel\/process', rejectDirectRenderExcel,/);
 assert.match(source,/router\.post\('\/export-excel\/render-proxy', requireTrustedExcelProxy/);
});

test('Render direct heavy Excel routes and job downloads are gated in source',()=>{
 const fs=require('node:fs');
 const source=fs.readFileSync(require('node:path').join(__dirname,'../routes/reportExportRoutes.js'),'utf8');
 const paths=['/export-excel','/export-excel/process','/export-excel/company-build-all',
 '/export-excel/company-file','/export-excel/jobs','/export-excel/jobs/:jobId',
 '/export-excel/jobs/:jobId/download','/export-excel/company-files','/export-excel/processes'];
 for(const route of paths){
  const matching=source.split('\\n').filter(line=>line.includes("('"+route+"',"));
  assert.ok(matching.length,route+' missing');
  for(const line of matching) assert.match(line,/rejectDirectRenderExcel, authMiddleware/,route+' bypass');
 }
});

test('DB URL must match explicit environment database identity',()=>{
 assert.throws(()=>resolveTarget({...env,TIDB_DATABASE_URL:'mysql://user:pass@host/worker_management'}),{code:'EXCEL_TARGET_ENV_MISMATCH'});
 assert.equal(resolveTarget({...env,TIDB_DATABASE_URL:'mysql://user:pass@host/worker_management_test'}),env.KTC_RENDER_API_BASE_URL);
});
test('Render job download is also protected from direct access',()=>{
 const fs=require('node:fs');
 const source=fs.readFileSync(require('node:path').join(__dirname,'../routes/reportExportRoutes.js'),'utf8');
 assert.match(source,/router\.get\('\/export-excel\/jobs\/:jobId\/download', rejectDirectRenderExcel, authMiddleware/);
});
