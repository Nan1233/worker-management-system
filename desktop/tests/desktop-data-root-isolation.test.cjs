'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../electron/platformPaths.cjs'), 'utf8');
function load(pkg, acceptance = null) {
  const module = { exports: {} };
  vm.runInNewContext(source, { module, process, require(id) {
    if (id === '../package.json') return pkg;
    if (id === './task18Acceptance.cjs') return { getAcceptance: () => acceptance };
    return require(id);
  } });
  return module.exports;
}
const home = path.resolve('synthetic-home');
for (const [platform, prefix] of [
  ['win32', ['AppData', 'Local']],
  ['darwin', ['Library', 'Application Support']],
  ['linux', ['.config']]
]) {
  test(platform + ': MAIN legacy root preserved and TEST isolated', () => {
    const main = load({ktcDeploymentEnvironment:'production'}).getDesktopDataRoot({platform, home});
    const testing = load({ktcDeploymentEnvironment:'test'}).getDesktopDataRoot({platform, home});
    assert.equal(main, path.join(home, ...prefix, 'KTC-Worker-Management'));
    assert.equal(testing, path.join(home, ...prefix, 'KTC-Worker-Management-Test'));
    assert.notEqual(main, testing);
  });
}
test('Windows Store TEST root preserved', () => {
  const root = load({ktcDeploymentEnvironment:'test', ktcStoreDistribution:true})
    .getDesktopDataRoot({platform:'win32', home});
  assert.equal(root, path.join(home,'AppData','Local','KTC-Worker-Management-Store-Test'));
});
test('Task18 active acceptance overrides ordinary metadata and documents', () => {
  const root = path.join(home,'acceptance');
  const docs = path.join(root,'Documents');
  const api = load({ktcDeploymentEnvironment:'acceptance'}, {root, dirs:{Documents:docs}});
  assert.equal(api.getDesktopDataRoot({platform:'win32',home}), root);
  assert.equal(api.getDocumentsRoot({home}), docs);
});
test('unknown, missing or inactive acceptance environment fails closed', () => {
  for (const environment of [undefined, 'staging', 'acceptance']) {
    assert.throws(() => load({ktcDeploymentEnvironment:environment}).getDesktopDataRoot({home}), /Invalid desktop data environment/);
  }
});
test('Store cannot use MAIN or non-Windows root', () => {
  assert.throws(() => load({ktcDeploymentEnvironment:'production',ktcStoreDistribution:true}).getDesktopDataRoot({platform:'win32',home}), /Invalid Store/);
  assert.throws(() => load({ktcDeploymentEnvironment:'test',ktcStoreDistribution:true}).getDesktopDataRoot({platform:'linux',home}), /Invalid Store/);
});
test('ordinary Documents root is unchanged', () => {
  for (const environment of ['test','production']) {
    assert.equal(load({ktcDeploymentEnvironment:environment}).getDocumentsRoot({home}), path.join(home,'Documents'));
  }
});
