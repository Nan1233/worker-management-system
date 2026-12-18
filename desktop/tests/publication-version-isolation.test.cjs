'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveFromGitHub } = require('../scripts/resolveTestBetaVersion.cjs');
const env = { KTC_TEST_DISTRIBUTION_REPOSITORY: 'example/test-feed', KTC_MAIN_DISTRIBUTION_REPOSITORY: 'example/main-feed' };
test('resolver queries only TEST distribution tags', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ktc-version-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const envFile = path.join(dir, 'env');
  const version = resolveFromGitHub({ env, envFile, packageVersion: '1.9.17', run: (cmd, args) => {
    assert.equal(cmd, 'gh');
    assert.equal(args[1], 'repos/example/test-feed/git/matching-refs/tags/v');
    return '[{"ref":"refs/tags/v1.9.18-beta.2"}]';
  }});
  assert.equal(version, '1.9.18-beta.3');
  assert.equal(fs.readFileSync(envFile, 'utf8'), 'RELEASE_VERSION=1.9.18-beta.3\n');
});
test('resolver rejects MAIN, legacy and missing config before calling GitHub', () => {
  const run = () => assert.fail('unexpected GitHub call');
  for (const repository of ['example/main-feed', 'Nan1233/worker-management-system']) {
    assert.throws(() => resolveFromGitHub({ repository, env, run }), /Wrong TEST/);
  }
  assert.throws(() => resolveFromGitHub({ env: {}, run }), /distribution repository/);
});
