'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveUpdateChannel, resolveDistributionFeed } = require('../electron/updateChannel.cjs');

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
  const {loadBuilder}=require('./recovery-publication-fixture.cjs');
  const profile = loadBuilder('electron-builder.test-beta.cjs');
  const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/publish-desktop-test-beta.yml'), 'utf8');
  const baseBuild = require('../package.json').build;
  assert.equal(profile.appId, baseBuild.appId);
  assert.deepEqual(profile.nsis, baseBuild.nsis);
  assert.deepEqual(profile.extraResources, baseBuild.extraResources);
  assert.equal(profile.publish[0].provider, 'github');
  assert.equal(profile.publish[0].channel, 'beta');
  assert.match(workflow, /--config electron-builder\.test-beta\.cjs/);
  assert.match(workflow, /scripts\/ensureBetaUpdateManifest\.cjs.*--verify-packaged/);
  assert.match(workflow, /scripts\/officialPublicationGate\.cjs test/);
  assert.match(workflow, /--publish never/);
  assert.doesNotMatch(workflow, /gh release create/);
  const publisher=fs.readFileSync(path.resolve(__dirname,'../scripts/officialPublicationGate.cjs'),'utf8');
  assert.match(publisher, /'beta\.yml'/);
  assert.match(publisher, /'--prerelease','--latest=false'/);
  assert.equal(profile.publish[0].owner,'example');
  assert.equal(profile.publish[0].repo,'test-feed');
});

test('TEST beta release auto-selects versions without manual semver input', () => {
  const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/publish-desktop-test-beta.yml'), 'utf8');
  const dispatch = workflow.slice(workflow.indexOf('on:'), workflow.indexOf('permissions:'));
  assert.doesNotMatch(dispatch, /version:/, 'manual version field must stay disabled');
  assert.match(workflow, /node scripts\/resolveTestBetaVersion\.cjs/);
  assert.match(workflow, /npm version \$env:RELEASE_VERSION/);
});


test('update dialogs identify the incoming release rather than the installed display label', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../electron/autoUpdate.cjs'), 'utf8');
  assert.match(source, /update-available[\s\S]*?message: `[^`]*\$\{info\.version\}/);
  assert.match(source, /update-downloaded[\s\S]*?message: `[^`]*\$\{info\.version\}/);
  assert.doesNotMatch(source, /ktcDisplayVersion|visibleVersion/);
});

test('updater diagnostics persist through the redacting desktop logger', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../electron/autoUpdate.cjs'), 'utf8');
  assert.match(source, /createDesktopLogger\(\(\) => app.getPath\('userData'\)\)/);
  assert.match(source, /writeUpdateLog\(/);
  assert.match(source, /currentVersion: app.getVersion\(\), channel: updateSettings.channel/);
});
test('explicit channel overrides retain existing distribution policy', () => {
  assert.throws(() => resolveUpdateChannel('test', 'latest'));
  assert.throws(() => resolveUpdateChannel('production', 'unknown'));
  assert.throws(() => resolveUpdateChannel('production', 'beta'));
});

test('distribution repositories must be distinct and never use the legacy source feed', () => {
  const feeds = {test:'example/test-dist', production:'example/main-dist'};
  assert.equal(resolveDistributionFeed('test', null, feeds).repo, 'test-dist');
  assert.equal(resolveDistributionFeed('production', null, feeds).repo, 'main-dist');
  assert.throws(() => resolveDistributionFeed('production', 'beta', feeds));
  assert.throws(() => resolveDistributionFeed('test', null, {}));
  assert.throws(() => resolveDistributionFeed('test', null, {test:'example/dist', production:'EXAMPLE/DIST'}));
  assert.throws(() => resolveDistributionFeed('test', null, {...feeds,test:'Nan1233/worker-management-system'}));
});
