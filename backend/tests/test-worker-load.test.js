'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {validateOrigin,loadTokens,percentile,run}=require('../scripts/testWorkerLoad.cjs');
test('only loopback or explicitly isolated TEST origin is permitted',()=>{
  assert.equal(validateOrigin('http://127.0.0.1:19080'),'http://127.0.0.1:19080');
  assert.equal(validateOrigin('https://ktc-be-test.nan978971.workers.dev','ISOLATED_TEST_ONLY'),'https://ktc-be-test.nan978971.workers.dev');
  for(const origin of ['https://ktc-backend.nan978971.workers.dev','https://ktc-be-test.nan978971.workers.dev','http://localhost.evil.example','http://127.0.0.1/path']) assert.throws(()=>validateOrigin(origin));
});
test('fixture requires distinct unexpired worker identities',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-load-'));
  const file=path.join(dir,'tokens.json');
  const token=(id,role='worker',exp=100)=>'a.'+Buffer.from(JSON.stringify({id,role,exp})).toString('base64url')+'.b';
  try {
    fs.writeFileSync(file,JSON.stringify([token(1),token(2)]));
    assert.equal(loadTokens(file,2,0).length,2);
    for(const entries of [[token(1),token(1)],[token(1),token(2,'admin')],[token(1),token(2,'worker',-1)]]) {
      fs.writeFileSync(file,JSON.stringify(entries)); assert.throws(()=>loadTokens(file,2,0));
    }
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
test('percentiles and mixed route report distinguish status and latency',async()=>{
  assert.equal(percentile([1,3,2,4],.95),4);
  const result=await run({origin:'http://127.0.0.1',tokens:['mock1','mock2','mock3'],durationSec:.1,thinkMs:5,requestFn:async()=>({status:'200',ms:2})});
  assert.equal(result.pass,true);assert.equal(Object.keys(result.byRoute).length,3);
});
test('auth failures stop load and fail the gate',async()=>{
  const result=await run({origin:'http://127.0.0.1',tokens:['mock'],durationSec:.1,thinkMs:5,requestFn:async()=>({status:'401',ms:2})});
  assert.equal(result.pass,false);assert.equal(result.stoppedReason,'AUTH_OR_PERMISSION');
});
