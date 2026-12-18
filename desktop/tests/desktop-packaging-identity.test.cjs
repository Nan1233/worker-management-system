'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const base = require('../package.json').build;
const {loadBuilder}=require('./recovery-publication-fixture.cjs');
const beta = loadBuilder('electron-builder.test-beta.cjs');
const officialMain = loadBuilder('electron-builder.production.cjs');
const main = require('../electron-builder.production.json');
const acceptance = require('../electron-builder.task18.json');
test('TEST and beta use isolated packaging identity', () => {
  for (const config of [base, beta]) {
    assert.equal(config.appId, 'vn.ktc.productioncontrol.test');
    assert.equal(config.productName, 'KTC Production Control TEST');
    assert.equal(config.nsis.shortcutName, 'KTC Production Control TEST');
    assert.equal(config.nsis.artifactName, 'KTC-Production-Control-TEST-Setup.exe');
    assert.equal(config.portable.artifactName, 'KTC-Production-Control-TEST.exe');
    assert.equal(config.nsis.deleteAppDataOnUninstall, false);
  }
});
test('MAIN retains legacy identity and production metadata', () => {
  assert.equal(main.appId, 'vn.ktc.productioncontrol');
  assert.equal(main.productName, 'KTC Production Control');
  assert.equal(main.nsis.shortcutName, 'KTC Production Control');
  assert.equal(main.nsis.artifactName, 'KTC-Production-Control-Setup.exe');
  assert.equal(main.portable.artifactName, 'KTC-Production-Control.exe');
  assert.equal(main.extraMetadata.ktcDeploymentEnvironment, 'production');
  for (const key of ['appId', 'productName']) assert.notEqual(main[key], base[key]);
  assert.deepEqual(main.extraResources, base.extraResources);
  assert.equal(officialMain.appId, main.appId);
  assert.equal(officialMain.publish[0].channel,'latest');
  assert.equal(officialMain.extraMetadata.ktcUpdateSignerPins.production,'B'.repeat(40));
});
test('Task18 retains independent acceptance identity', () => {
  assert.equal(acceptance.appId, 'vn.ktc.productioncontrol.task18');
  assert.equal(acceptance.nsis.artifactName, 'KTC-Task18-Setup.exe');
  assert.equal(acceptance.publish, null);
});
test('Store remains independent of official updater publication profiles',()=>{
  const values={KTC_STORE_IDENTITY_NAME:'Synthetic.Store',KTC_STORE_PUBLISHER:'CN=Synthetic',KTC_STORE_PUBLISHER_DISPLAY_NAME:'Synthetic',KTC_STORE_APPLICATION_ID:'SyntheticApp'};
  const old=Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]]));
  try {
    Object.assign(process.env,values);
    const store=require('../electron-builder.store.cjs');
    assert.equal(store.appId,'vn.ktc.productioncontrol');
    assert.equal(store.appx.identityName,values.KTC_STORE_IDENTITY_NAME);
    assert.equal(store.appx.applicationId,values.KTC_STORE_APPLICATION_ID);
    assert.equal(store.extraMetadata.ktcStoreDistribution,true);
    assert.equal(store.extraMetadata.ktcDeploymentEnvironment,'test');
    assert.equal(store.publish,null);
    assert.deepEqual(store.win.target,[{target:'appx',arch:['x64']}]);
  } finally { for(const [key,value] of Object.entries(old)) { if(value===undefined) delete process.env[key]; else process.env[key]=value; } }
});
