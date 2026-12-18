'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { ensureBetaManifest } = require('../scripts/ensureBetaUpdateManifest.cjs');

const env = { KTC_TEST_DISTRIBUTION_REPOSITORY: 'example/test-feed', KTC_MAIN_DISTRIBUTION_REPOSITORY: 'example/main-feed' };

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ktc-beta-update-'));
  fs.writeFileSync(path.join(directory, 'KTC-Production-Control-TEST-Setup.exe'), Buffer.from('simulated NSIS setup bytes'));
  fs.writeFileSync(path.join(directory, 'KTC-Production-Control-TEST-Setup.exe.blockmap'), Buffer.from('blockmap'));
  return directory;
}

test('beta manifest is generated from installer bytes and checked on the second pass', async (t) => {
  const directory = fixture();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const a = await ensureBetaManifest({ directory, env, version: '1.9.18-beta.1' });
  assert.equal(a.size, Buffer.byteLength('simulated NSIS setup bytes'));
  const yml = fs.readFileSync(a.manifestPath, 'utf8');
  assert.match(yml, /^version: 1\.9\.18-beta\.1$/m);
  assert.match(yml, /^path: KTC-Production-Control-TEST-Setup\.exe$/m);
  assert.match(yml, /^\s+size: 26$/m);
  assert.equal((yml.match(/sha512:/g) || []).length, 2);
  const b = await ensureBetaManifest({ directory, env, version: '1.9.18-beta.1' });
  assert.equal(b.sha512, a.sha512);
});

test('a stale beta manifest never authorizes a changed installer', async (t) => {
  const directory = fixture();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  await ensureBetaManifest({ directory, env, version: '1.9.18-beta.1' });
  fs.appendFileSync(path.join(directory, 'KTC-Production-Control-TEST-Setup.exe'), 'changed');
  await assert.rejects(
    ensureBetaManifest({ directory, env, version: '1.9.18-beta.1' }),
    /does not match/
  );
});

test('release refuses to generate metadata without blockmap or with invalid version', async (t) => {
  const directory = fixture();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  await assert.rejects(ensureBetaManifest({ directory, env, version: 'e.g. 1.9.18-beta.1' }), /Invalid/);
  fs.rmSync(path.join(directory, 'KTC-Production-Control-TEST-Setup.exe.blockmap'));
  await assert.rejects(ensureBetaManifest({ directory, env, version: '1.9.18-beta.1' }), /Missing/);
  assert.equal(fs.existsSync(path.join(directory, 'beta.yml')), false);
});

test('packaged feed must match the configured TEST repository and explicit beta channel', async (t) => {
  const directory = fixture();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const resources = path.join(directory, 'win-unpacked', 'resources');
  fs.mkdirSync(resources, { recursive: true });
  const config = path.join(resources, 'app-update.yml');
  const args = { directory, env, version: '1.9.18-beta.1', verifyPackaged: true };
  fs.writeFileSync(config, 'provider: github\nowner: example\nrepo: test-feed\nchannel: beta\n');
  await ensureBetaManifest(args);
  for (const body of ['repo: main-feed\nchannel: beta', 'repo: test-feed\nchannel: latest', 'repo: test-feed']) {
    fs.writeFileSync(config, 'provider: github\nowner: example\n' + body + '\n');
    await assert.rejects(ensureBetaManifest(args), /expected GitHub beta/);
  }
});
test('missing distribution configuration refuses manifest generation', async (t) => {
  const directory = fixture();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  await assert.rejects(ensureBetaManifest({ directory, env: {}, version: '1.9.18-beta.1' }), /distribution repository/);
});
