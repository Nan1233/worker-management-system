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
  assert.match(source, /autoUpdater\\.channel = updateSettings\\.channel/);
  assert.match(source, /autoUpdater\\.autoInstallOnAppQuit = false/);
  assert.match(source, /autoUpdater\\.allowDowngrade = false/);
  assert.match(source, /isPortableBuild\\(\\)/);
  assert.match(launcher, /AUTO_UPDATER_LOADED_AFTER_STARTUP/);
});

test('Production release keeps the visible Desktop version separate from its technical package version', () => {
  const pkg = require('../package.json');
  const source = fs.readFileSync(path.resolve(__dirname, '../electron/autoUpdate.cjs'), 'utf8');
  const production = require('../electron-builder.production.json');
  assert.equal(pkg.version, '1.9.27');
  assert.equal(pkg.ktcDisplayVersion, '1.9.17');
  assert.equal(production.extraMetadata.ktcDeploymentEnvironment, 'production');
  assert.equal(production.buildVersion, '1.9.27');
  assert.equal(production.extraMetadata.ktcDisplayVersion, '1.9.18');
  assert.match(source, /const visibleVersion = \\(version\\) => ktcDisplayVersion \\|\\| version/);
  assert.deepEqual(resolveUpdateChannel('production'), { channel: 'latest', allowPrerelease: false });
});

test('Production release workflow requires trusted signing and publishes latest.yml', () => {
  const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/publish-desktop-production.yml'), 'utf8');
  assert.match(workflow, /github\\.ref == 'refs\\/heads\\/main'/);
  assert.match(workflow, /release:verify:production/);
  assert.match(workflow, /release:verify:manifest/);
  assert.match(workflow, /release\\/latest\\.yml/);
  assert.match(workflow, /--latest/);
});
