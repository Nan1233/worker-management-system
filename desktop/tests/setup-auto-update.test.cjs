'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveUpdateChannel } = require('../electron/updateChannel.cjs');

test('TEST installers subscribe only to beta updates by default', () => {
  assert.deepEqual(resolveUpdateChannel('test'), { channel: 'beta', allowPrerelease: true });
});
test('production installers subscribe only to stable updates by default', () => {
  assert.deepEqual(resolveUpdateChannel('production'), { channel: 'latest', allowPrerelease: false });
});
test('production-connected build can explicitly stay on the beta update feed', () => {
  assert.deepEqual(resolveUpdateChannel('production', 'beta'), { channel: 'beta', allowPrerelease: true });
});
test('unknown deployment profile or update channel fails closed', () => {
  assert.throws(() => resolveUpdateChannel('staging'));
  assert.throws(() => resolveUpdateChannel('production', 'preview'));
});
test('updater starts after launch and does not silently install on quit', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../electron/autoUpdate.cjs'), 'utf8');
  const launcher = fs.readFileSync(path.resolve(__dirname, '../electron/launcher.cjs'), 'utf8');
  assert.match(source, /resolveUpdateChannel\(ktcDeploymentEnvironment, ktcUpdateChannel\)/);
  assert.match(source, /autoUpdater\.channel = updateSettings\.channel/);
  assert.match(source, /autoUpdater\.autoInstallOnAppQuit = false/);
  assert.match(source, /autoUpdater\.allowDowngrade = false/);
  assert.match(source, /isPortableBuild\(\)/);
  assert.match(launcher, /AUTO_UPDATER_LOADED_AFTER_STARTUP/);
});

test('Production Beta build keeps production endpoints, Beta feed, and separate user-facing version', () => {
  const pkg = require('../package.json');
  const source = fs.readFileSync(path.resolve(__dirname, '../electron/autoUpdate.cjs'), 'utf8');
  const production = require('../electron-builder.production.json');
  const productionBeta = require('../electron-builder.production-beta.json');
  assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-beta\.\d+)?$/);
  assert.match(pkg.ktcDisplayVersion, /^\d+\.\d+\.\d+$/);
  assert.equal(production.extraMetadata.ktcDeploymentEnvironment, 'production');
  assert.equal(production.extraMetadata.ktcDisplayVersion, '1.9.18');
  assert.equal(resolveUpdateChannel(production.extraMetadata.ktcDeploymentEnvironment, production.extraMetadata.ktcUpdateChannel).channel, 'latest');
  assert.equal(productionBeta.extraMetadata.ktcDeploymentEnvironment, 'production');
  assert.equal(productionBeta.extraMetadata.ktcUpdateChannel, 'beta');
  assert.equal(productionBeta.buildVersion, '1.9.27');
  assert.equal(productionBeta.extraMetadata.ktcDisplayVersion, '1.9.18');
  assert.match(source, /const visibleVersion = \(version\) => ktcDisplayVersion \|\| version/);
  assert.deepEqual(resolveUpdateChannel(productionBeta.extraMetadata.ktcDeploymentEnvironment, productionBeta.extraMetadata.ktcUpdateChannel), { channel: 'beta', allowPrerelease: true });
});

test('Production release workflow publishes unsigned migration and stable feeds', () => {
  const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/publish-desktop-production.yml'), 'utf8');
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.doesNotMatch(workflow, /release:verify:production/);
  assert.match(workflow, /electron-builder\.production-beta\.json/);
  assert.match(workflow, /release:verify:manifest/);
  assert.match(workflow, /CSC_IDENTITY_AUTO_DISCOVERY: 'false'/);
  assert.match(workflow, /beta\.yml/);
  assert.match(workflow, /release\/latest\.yml/);
  assert.match(workflow, /--latest/);
});

test('Beta migration packages KTC icons and explicit beta feed, with persistent updater diagnostics', () => {
  const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/publish-desktop-test-beta.yml'), 'utf8');
  const source = fs.readFileSync(path.resolve(__dirname, '../electron/autoUpdate.cjs'), 'utf8');
  assert.match(workflow, /signAndEditExecutable: true/);
  assert.match(workflow, /assets\/icon\.ico/);
  assert.match(workflow, /assets\/icon\.png/);
  assert.match(workflow, /channel: 'beta'/);
  assert.match(source, /createDesktopLogger/);
  assert.match(source, /writeUpdateLog\('INFO'/);
  assert.match(source, /logUpdate\('INIT'/);
});
