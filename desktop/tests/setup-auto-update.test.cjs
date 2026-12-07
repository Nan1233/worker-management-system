'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveUpdateChannel } = require('../electron/updateChannel.cjs');

test('TEST installers subscribe only to beta updates', () => {
  assert.deepEqual(resolveUpdateChannel('test'), { channel: 'beta', allowPrerelease: true });
});
test('production installers subscribe only to stable updates', () => {
  assert.deepEqual(resolveUpdateChannel('production'), { channel: 'latest', allowPrerelease: false });
});
test('unknown deployment profile fails closed', () => {
  assert.throws(() => resolveUpdateChannel('staging'));
});
test('updater starts after launch and does not silently install on quit', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../electron/autoUpdate.cjs'), 'utf8');
  const launcher = fs.readFileSync(path.resolve(__dirname, '../electron/launcher.cjs'), 'utf8');
  assert.match(source, /autoUpdater\.channel = updateSettings\.channel/);
  assert.match(source, /autoUpdater\.autoInstallOnAppQuit = false/);
  assert.match(source, /isPortableBuild\(\)/);
  assert.match(launcher, /AUTO_UPDATER_LOADED_AFTER_STARTUP/);
});

test('TEST Setup release workflow pins GitHub beta channel and requires beta manifest', () => {
  const profile = require('../electron-builder.test-beta.cjs');
  const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/publish-desktop-test-beta.yml'), 'utf8');
  const baseBuild = require('../package.json').build;
  assert.equal(profile.appId, baseBuild.appId);
  assert.deepEqual(profile.nsis, baseBuild.nsis);
  assert.deepEqual(profile.extraResources, baseBuild.extraResources);
  assert.equal(profile.publish[0].provider, 'github');
  assert.equal(profile.publish[0].channel, 'beta');
  assert.match(workflow, /--config electron-builder\.test-beta\.cjs/);
  assert.match(workflow, /release\/beta\.yml/);
  assert.match(workflow, /--prerelease --latest=false/);
});

test('TEST beta release auto-selects versions without manual semver input', () => {
  const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/publish-desktop-test-beta.yml'), 'utf8');
  const dispatch = workflow.slice(workflow.indexOf('on:'), workflow.indexOf('permissions:'));
  assert.doesNotMatch(dispatch, /version:/, 'manual version field must stay disabled');
  assert.match(workflow, /node scripts\/resolveTestBetaVersion\.cjs/);
  assert.match(workflow, /npm version \$env:RELEASE_VERSION/);
});


test('Production release keeps the visible Desktop version while publishing a higher technical version', () => {
  const pkg = require('../package.json');
  const source = fs.readFileSync(path.resolve(__dirname, '../electron/autoUpdate.cjs'), 'utf8');
  const production = require('../electron-builder.production.json');
  assert.equal(pkg.version, '1.9.27');
  assert.equal(pkg.ktcDisplayVersion, '1.9.17');
  assert.equal(production.extraMetadata.ktcDeploymentEnvironment, 'production');
  assert.equal(production.buildVersion, '1.9.17');
  assert.equal(production.extraMetadata.ktcDisplayVersion, '1.9.17');
  assert.match(source, /const visibleVersion = \(version\) => ktcDisplayVersion \|\| version/);
  assert.deepEqual(resolveUpdateChannel('production'), { channel: 'latest', allowPrerelease: false });
});

test('Production release workflow requires trusted signing and publishes latest.yml', () => {
  const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/publish-desktop-production.yml'), 'utf8');
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /release:verify:production/);
  assert.match(workflow, /release:verify:manifest/);
  assert.match(workflow, /release\/latest\.yml/);
  assert.match(workflow, /--latest/);
});
