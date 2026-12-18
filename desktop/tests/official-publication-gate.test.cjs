'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {assertTrustedSignature}=require('../scripts/verifyWindowsRelease.cjs');
const {assertPackage,assertPackagedTrust,assertPackagedRuntime}=require('../scripts/officialPublicationGate.cjs');
const pin='A'.repeat(40);
const sig={status:'Valid',thumbprint:pin,expires:'2099-01-01T00:00:00Z'};
test('trusted signature policy accepts matching valid evidence',()=>assert.doesNotThrow(()=>assertTrustedSignature(sig,pin)));
test('unsigned, untrusted, wrong signer and expired evidence fail',()=>{
 for(const status of ['NotSigned','UntrustedRoot','NotTrusted','HashMismatch']) assert.throws(()=>assertTrustedSignature({...sig,status},pin));
 assert.throws(()=>assertTrustedSignature(sig,'B'.repeat(40)));
 assert.throws(()=>assertTrustedSignature(sig,''));
 assert.throws(()=>assertTrustedSignature({...sig,expires:'2000-01-01'},pin));
});
test('official package metadata rejects cross environment, version, feed and acceptance',()=>{
 const feed={owner:'example',repo:'test-feed',channel:'beta'};
 const pkg={version:'1.2.3-beta.1',ktcOfficialAppId:'vn.ktc.productioncontrol.test',ktcDeploymentEnvironment:'test',ktcUpdateChannel:'beta',ktcDistributionFeeds:{test:'example/test-feed'}};
 assert.doesNotThrow(()=>assertPackage(pkg,'test',pkg.version,feed));
 for(const override of [{version:'1.2.4'},{ktcOfficialAppId:'vn.ktc.productioncontrol'},{ktcDeploymentEnvironment:'acceptance'},{ktcDeploymentEnvironment:'production'},{ktcUpdateChannel:'latest'},{ktcDistributionFeeds:{test:'example/main-feed'}},{ktcTask18Package:true},{ktcTask18Acceptance:true},{ktcStoreDistribution:true}]) assert.throws(()=>assertPackage({...pkg,...override},'test',pkg.version,feed));
});

test('publisher checks both packaged anchors and signer pins against controlled configuration',()=>{
  const {env}=require('./recovery-publication-fixture.cjs');
  const {resolveTrustConfiguration}=require('../scripts/publicationConfig.cjs');
  const expected=resolveTrustConfiguration(env);
  assert.doesNotThrow(()=>assertPackagedTrust(expected,env));
  assert.throws(()=>assertPackagedTrust({},env));
  assert.throws(()=>assertPackagedTrust({...expected,ktcUpdateTrustKeys:{...expected.ktcUpdateTrustKeys,test:expected.ktcUpdateTrustKeys.production}},env));
  assert.throws(()=>assertPackagedTrust({...expected,ktcUpdateSignerPins:{...expected.ktcUpdateSignerPins,test:'C'.repeat(40)}},env));
});

test('official archive runtime rejects missing verifier and updater dependency',()=>{
  const reader = name => Buffer.from(name.endsWith('/package.json') ? '{"name":"electron-updater"}' : 'module');
  assert.doesNotThrow(()=>assertPackagedRuntime(reader));
  for(const missing of ['electron/updateMetadataTrust.cjs','electron/installerTrust.cjs','electron/windowsSignature.cjs','node_modules/electron-updater/package.json']) {
    assert.throws(()=>assertPackagedRuntime(name=>name===missing?Buffer.alloc(0):reader(name)));
  }
  assert.throws(()=>assertPackagedRuntime(name=>name.endsWith('/package.json')?Buffer.from('{}'):reader(name)));
});
