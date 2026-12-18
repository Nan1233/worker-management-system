'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolvePublication,resolveOfficialPublication } = require('../scripts/publicationConfig.cjs');
const env = { KTC_TEST_DISTRIBUTION_REPOSITORY: 'example/test-feed', KTC_MAIN_DISTRIBUTION_REPOSITORY: 'example/main-feed' };
test('TEST beta and MAIN latest resolve separate repositories', () => {
  assert.deepEqual(resolvePublication('test', env).publish, [{provider:'github',owner:'example',repo:'test-feed',channel:'beta'}]);
  assert.deepEqual(resolvePublication('production', env).publish, [{provider:'github',owner:'example',repo:'main-feed',channel:'latest'}]);
  assert.deepEqual(resolvePublication('test', env).extraMetadata.ktcDistributionFeeds, {test:'example/test-feed',production:'example/main-feed'});
});
test('missing or malformed repository fails closed', () => {
  for (const value of [undefined, '', 'https://github.com/example/feed', 'example/..']) {
    assert.throws(() => resolvePublication('test', {...env,KTC_TEST_DISTRIBUTION_REPOSITORY:value}));
    assert.throws(() => resolvePublication('production', {...env,KTC_MAIN_DISTRIBUTION_REPOSITORY:value}));
  }
});
test('shared repository and legacy source repository are rejected', () => {
  assert.throws(() => resolvePublication('test', {...env,KTC_MAIN_DISTRIBUTION_REPOSITORY:'EXAMPLE/TEST-FEED'}));
  assert.throws(() => resolvePublication('production', {...env,KTC_TEST_DISTRIBUTION_REPOSITORY:'Nan1233/worker-management-system'}));
});
test('wrong channel and unknown environment are rejected', () => {
  assert.throws(() => resolvePublication('test', env, 'latest'));
  assert.throws(() => resolvePublication('production', env, 'beta'));
  assert.throws(() => resolvePublication('acceptance', env));
});

test('official profiles embed only distinct public verification keys and pins', () => {
  const {env: fixture}=require('./recovery-publication-fixture.cjs');
  const config=resolveOfficialPublication('test',fixture);
  assert.equal(config.forceCodeSigning,true);
  assert.equal(config.asar,true);
  assert.equal(resolveOfficialPublication('production',fixture).asar,true);
  assert.match(config.extraMetadata.ktcUpdateTrustKeys.test,/BEGIN PUBLIC KEY/);
  assert.equal(config.extraMetadata.ktcUpdateSignerPins.test,'A'.repeat(40));
  assert.notEqual(config.extraMetadata.ktcUpdateTrustKeys.test,config.extraMetadata.ktcUpdateTrustKeys.production);
  for(const change of [
    {KTC_TEST_UPDATE_PUBLIC_KEY:undefined},
    {KTC_MAIN_UPDATE_PUBLIC_KEY:fixture.KTC_TEST_UPDATE_PUBLIC_KEY},
    {KTC_TEST_UPDATE_PUBLIC_KEY:'-----BEGIN PRIVATE KEY-----'},
    {KTC_TEST_SIGNER_THUMBPRINT:undefined},
    {KTC_MAIN_SIGNER_THUMBPRINT:fixture.KTC_TEST_SIGNER_THUMBPRINT},
  ]) assert.throws(()=>resolveOfficialPublication('test',{...fixture,...change}));
});
