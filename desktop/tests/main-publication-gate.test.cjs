'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {validateMain,ensureMainManifest,verifyAssets}=require('../scripts/mainPublicationGate.cjs');
const env={GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:'Nan1233/worker-management-system',GH_TOKEN:'synthetic',KTC_MAIN_SIGNER_THUMBPRINT:'A'.repeat(40),KTC_TEST_DISTRIBUTION_REPOSITORY:'example/test-feed',KTC_MAIN_DISTRIBUTION_REPOSITORY:'example/main-feed'};
test('MAIN uses latest and its own repository',()=>assert.deepEqual(validateMain(env,'1.2.3'),{provider:'github',owner:'example',repo:'main-feed',channel:'latest'}));
test('MAIN rejects beta and wrong branch',()=>{
  assert.throws(()=>validateMain(env,'1.2.3-beta.1'),/stable version/);
  assert.throws(()=>validateMain({...env,GITHUB_REF:'refs/heads/test'},'1.2.3'),/Invalid MAIN source/);
});
test('MAIN rejects missing token, signer pin and shared feed',()=>{
  assert.throws(()=>validateMain({...env,GH_TOKEN:'',GITHUB_TOKEN:'source'},'1.2.3'),/credential/);
  assert.throws(()=>validateMain({...env,KTC_MAIN_SIGNER_THUMBPRINT:''},'1.2.3'),/signer pin/);
  assert.throws(()=>validateMain({...env,KTC_MAIN_DISTRIBUTION_REPOSITORY:'example/test-feed'},'1.2.3'),/distinct/);
});

test('MAIN manifest derives only from MAIN bytes and rejects stale bytes or TEST feed',t=>{
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-main-manifest-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const setup=path.join(dir,'KTC-Production-Control-Setup.exe');
  fs.writeFileSync(setup,'synthetic MAIN installer');
  fs.writeFileSync(setup+'.blockmap','synthetic block map');
  fs.writeFileSync(path.join(dir,'KTC-Production-Control.exe'),'synthetic portable');
  const resources=path.join(dir,'win-unpacked','resources');fs.mkdirSync(resources,{recursive:true});
  fs.writeFileSync(path.join(resources,'app-update.yml'),'provider: github\nowner: example\nrepo: main-feed\nchannel: latest\n');
  const feed=validateMain(env,'1.2.3');
  assert.doesNotThrow(()=>ensureMainManifest(dir,'1.2.3',feed));
  assert.doesNotThrow(()=>verifyAssets(dir,'1.2.3',feed));
  assert.throws(()=>verifyAssets(dir,'1.2.3',{...feed,repo:'test-feed',channel:'beta'}));
  fs.writeFileSync(setup,'different bytes');
  assert.throws(()=>ensureMainManifest(dir,'1.2.3',feed));
});
