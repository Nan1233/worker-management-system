'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  isTrustedRendererNavigation,
  isSafeExternalUrl,
  isRetrySafeMethod,
  assertImportFileSize,
  ReportImportPreviewGuard,
} = require('../electron/securityPolicy.cjs');

test('renderer navigation is limited to explicitly trusted packaged files', () => {
  const frontend = path.resolve('/app/frontend/dist/index.html');
  const offline = path.resolve('/app/assets/offline.html');
  const toFileUrl = (p) => `file://${p}`;
  assert.equal(isTrustedRendererNavigation(toFileUrl(frontend), [frontend, offline]), true);
  assert.equal(isTrustedRendererNavigation(`${toFileUrl(frontend)}#/worker`, [frontend, offline]), true);
  assert.equal(isTrustedRendererNavigation('data:text/html,<script>alert(1)</script>', [frontend, offline]), false);
  assert.equal(isTrustedRendererNavigation('about:blank', [frontend, offline]), false);
  assert.equal(isTrustedRendererNavigation('file:///etc/passwd', [frontend, offline]), false);
});

test('only http/https schemes may be opened externally', () => {
  assert.equal(isSafeExternalUrl('https://example.com'), true);
  assert.equal(isSafeExternalUrl('http://example.com'), true);
  assert.equal(isSafeExternalUrl('file:///tmp/a'), false);
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExternalUrl('data:text/html,x'), false);
});

test('automatic retry is disabled for mutation methods', () => {
  assert.equal(isRetrySafeMethod('GET'), true);
  assert.equal(isRetrySafeMethod('HEAD'), true);
  assert.equal(isRetrySafeMethod('POST'), false);
  assert.equal(isRetrySafeMethod('PUT'), false);
  assert.equal(isRetrySafeMethod('PATCH'), false);
  assert.equal(isRetrySafeMethod('DELETE'), false);
});

test('report import apply is bound to the native-previewed file and expires', () => {
  let now = 1_000;
  const guard = new ReportImportPreviewGuard({ ttlMs: 100, now: () => now });
  const selected = path.resolve('/tmp/selected.xlsx');
  guard.remember(selected);
  assert.equal(guard.assertAllowed(selected), selected);
  assert.throws(() => guard.assertAllowed('/tmp/other.xlsx'), { code: 'KTC_IMPORT_FILE_MISMATCH' });
  now += 101;
  assert.throws(() => guard.assertAllowed(selected), { code: 'KTC_IMPORT_PREVIEW_EXPIRED' });
});

test('oversized Excel import is rejected before parsing', () => {
  assert.equal(assertImportFileSize(1024, 2048), 1024);
  assert.throws(() => assertImportFileSize(4096, 2048), { code: 'KTC_IMPORT_FILE_TOO_LARGE' });
});

test('Task18 HashRouter trust boundary only', async () => {
  const fs=require('node:fs');
  const acceptance=require('../electron/task18Acceptance.cjs');
  const {isTrustedIpcSender}=require('../electron/securityPolicy.cjs');
  const keys=['KTC_TASK18_ACCEPTANCE','KTC_TASK18_RUNTIME_TEST','KTC_TASK18_REAL_UI'];
  const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  let a;
  try {
    process.env.KTC_TASK18_ACCEPTANCE='1';
    process.env.KTC_TASK18_RUNTIME_TEST='1';
    delete process.env.KTC_TASK18_REAL_UI;
    assert.equal(acceptance.requested({},process.env,false),true);
    a=acceptance.activate();
    const {frontendUrl,apiUrl}=await a.listen();
    process.env.KTC_TASK18_REAL_UI='1';
    assert.equal(acceptance.requested({},process.env,false),true);
    const url=frontendUrl+'/#/admin/approved';
    assert.equal(isTrustedRendererNavigation(url),true);
    assert.equal(isTrustedRendererNavigation('https://example.invalid/#/admin/approved'),false);
    const other=new URL(frontendUrl);other.port=String(Number(other.port)===65535?65534:Number(other.port)+1);
    assert.equal(isTrustedRendererNavigation(other.origin+'/#/admin/approved'),false);
    const frame={url},sender={isDestroyed:()=>false,mainFrame:frame};
    assert.equal(isTrustedIpcSender({sender,senderFrame:frame}),true);
    assert.equal(isTrustedIpcSender({sender,senderFrame:{url}}),false);
    assert.throws(()=>acceptance.requested({},process.env,true),{code:'TASK18_ISOLATION_BLOCKED'});
    assert.equal(a.assertUrl(apiUrl+'/health').href,apiUrl+'/health');
    assert.throws(()=>a.assertUrl(apiUrl+'/health#/admin'),{code:'TASK18_ISOLATION_BLOCKED'});
    assert.throws(()=>a.assertUrl(frontendUrl+'/#/admin'),{code:'TASK18_ISOLATION_BLOCKED'});
    assert.throws(()=>a.assertUrl(other.origin+'/api/health'),{code:'TASK18_ISOLATION_BLOCKED'});
    assert.throws(()=>a.assertUrl('https://example.invalid/api/health'),{code:'TASK18_ISOLATION_BLOCKED'});
    delete process.env.KTC_TASK18_REAL_UI;
    assert.equal(isTrustedRendererNavigation(url),false);
  } finally {
    if(a){await a.close();await fs.promises.rm(a.root,{recursive:true,force:true,maxRetries:8,retryDelay:150});assert.equal(fs.existsSync(a.root),false);}
    for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}
  }
  console.log('TASK18_HASHROUTER_SECURITY_PASS');
});
