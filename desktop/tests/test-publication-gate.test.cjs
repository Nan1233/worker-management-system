'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateTestPublication } = require('../scripts/testPublicationGate.cjs');
const env = { GITHUB_REF:'refs/heads/test', GITHUB_EVENT_NAME:'workflow_dispatch', GITHUB_REPOSITORY:'Nan1233/worker-management-system', GH_TOKEN:'synthetic-test-only', KTC_TEST_DISTRIBUTION_REPOSITORY:'example/test-feed', KTC_MAIN_DISTRIBUTION_REPOSITORY:'example/main-feed' };
test('valid TEST publication resolves only TEST feed', () => {
  assert.equal(validateTestPublication(env), 'example/test-feed');
});
test('wrong branch, event and source are rejected', () => {
  for (const overrides of [{GITHUB_REF:'refs/heads/main'}, {GITHUB_EVENT_NAME:'push'}, {GITHUB_REPOSITORY:'example/fork'}]) {
    assert.throws(() => validateTestPublication({...env,...overrides}), /Invalid TEST publication source/);
  }
});
test('missing dedicated token never falls back to GITHUB_TOKEN', () => {
  assert.throws(() => validateTestPublication({...env,GH_TOKEN:'',GITHUB_TOKEN:'synthetic-source-only'}), /Missing TEST distribution credential/);
});
test('missing, shared and legacy feeds are rejected', () => {
  for (const overrides of [{KTC_TEST_DISTRIBUTION_REPOSITORY:''},{KTC_MAIN_DISTRIBUTION_REPOSITORY:'EXAMPLE/TEST-FEED'},{KTC_TEST_DISTRIBUTION_REPOSITORY:'Nan1233/worker-management-system'}]) {
    assert.throws(() => validateTestPublication({...env,...overrides}), /distribution repositor/i);
  }
});
