'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createUpdaterFixture}=require('./recovery-updater-fixture.cjs');
for(const environment of ['test','production'])test('signed publisher-to-updater event contract: '+environment,async t=>{
  const f=createUpdaterFixture(t,{environment});
  await Promise.resolve();await f.check();await f.available();await f.downloaded();
  assert.deepEqual(f.calls,{check:1,download:1,install:1,dialog:2,timers:2,feed:1,fetch:1,verify:2});
  assert.throws(()=>f.updater.quitAndInstall());
  assert.equal(f.updater.autoInstallOnAppQuit,false);
});
test('missing trust configuration blocks feed setup, checks and dialogs',async t=>{
  const f=createUpdaterFixture(t,{badConfig:true});
  await Promise.resolve();await f.check();await f.available();await f.downloaded();
  assert.deepEqual(f.calls,{check:0,download:0,install:0,dialog:0,timers:0,feed:0,fetch:0,verify:0});
});
test('invalid metadata signature blocks download before consent dialog',async t=>{
  const f=createUpdaterFixture(t,{badEnvelope:true});
  await f.available();await f.downloaded();
  assert.equal(f.calls.dialog,0);assert.equal(f.calls.download,0);assert.equal(f.calls.install,0);
});
test('Later at download consent never authorizes download or unsolicited install',async t=>{
  const f=createUpdaterFixture(t,{responses:[1]});
  await f.available();await f.downloaded();
  assert.equal(f.calls.download,0);assert.equal(f.calls.install,0);assert.equal(f.calls.verify,0);
});
test('Later at installer consent never installs on quit',async t=>{
  const f=createUpdaterFixture(t,{responses:[0,1]});
  await f.available();await f.downloaded();f.app.emit('before-quit');
  assert.equal(f.calls.download,1);assert.equal(f.calls.verify,1);assert.equal(f.calls.install,0);
  assert.equal(f.updater.autoInstallOnAppQuit,false);assert.throws(()=>f.updater.quitAndInstall());
});
test('replacement after download consent blocks second hash verification',async t=>{
  const f=createUpdaterFixture(t,{replaceOnInstall:true});
  await f.available();await f.downloaded();
  assert.equal(f.calls.verify,2);assert.equal(f.calls.install,0);
  assert.ok(f.logs.includes('KTC_AUTO_UPDATE_INSTALL_FAILED'));
});
test('changed native updater target blocks installation',async t=>{
  const f=createUpdaterFixture(t,{targetSwap:true});
  await f.available();await f.downloaded();
  assert.equal(f.calls.verify,1);assert.equal(f.calls.install,0);
  assert.ok(f.logs.includes('KTC_AUTO_UPDATE_INSTALL_FAILED'));
});
test('unsolicited downloaded event never reaches verifier or install',async t=>{
  const f=createUpdaterFixture(t);
  await f.downloaded();assert.equal(f.calls.verify,0);assert.equal(f.calls.install,0);
});
test('TEST local Excel fallback distinct from MAIN and Store, explicit Documents unchanged',()=>{
 const {defaultExportFolder}=require('../electron/excelExportRoot.cjs');
 assert.equal(defaultExportFolder({ktcDeploymentEnvironment:'test'}),'KTC-Test');
 assert.equal(defaultExportFolder({ktcDeploymentEnvironment:'production'}),'KTC');
 assert.equal(defaultExportFolder({ktcDeploymentEnvironment:'test',ktcStoreDistribution:true}),'KTC-Store-Test');
 assert.throws(()=>defaultExportFolder({ktcDeploymentEnvironment:'production',ktcStoreDistribution:true}));
});
