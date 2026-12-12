'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, 'electron', name), 'utf8');

test('portable exe never invokes the installer auto-update flow', async () => {
  const vm = require('node:vm');
  const { EventEmitter } = require('node:events');
  for (const mode of ['portable', 'store', 'windows-store', 'unpackaged', 'installer']) {
    const app = Object.assign(new EventEmitter(), { isPackaged: mode !== 'unpackaged', getVersion: () => '1.0.0', whenReady: () => Promise.resolve() });
    const calls = { check: 0, download: 0, install: 0, dialog: 0, timers: 0 };
    const updater = Object.assign(new EventEmitter(), {
      checkForUpdates: async () => { calls.check++; },
      downloadUpdate: async () => { calls.download++; },
      quitAndInstall: () => { calls.install++; }
    });
    const timer = () => { calls.timers++; return { unref() {} }; };
    const module = { exports: {} };
    vm.runInNewContext(read('autoUpdate.cjs'), {
      module, console: { info() {} },
      process: { env: mode === 'portable' ? { PORTABLE_EXECUTABLE_FILE: 'synthetic.exe' } : {}, windowsStore: mode === 'windows-store' },
      setTimeout: timer, setInterval: timer, clearTimeout() {}, clearInterval() {},
      require(name) {
        if (name === 'electron') return { app, dialog: { showMessageBox: async () => { calls.dialog++; return { response: 0 }; } } };
        if (name === 'electron-updater') return { autoUpdater: updater };
        if (name === './updateChannel.cjs') return { resolveUpdateChannel: () => ({ channel: 'beta', allowPrerelease: true }) };
        if (name === '../package.json') return { ktcDeploymentEnvironment: 'test', ktcStoreDistribution: mode === 'store' };
        throw new Error('Unexpected import: ' + name);
      }
    });
    await Promise.resolve();
    await module.exports.checkForUpdates();
    for (const event of ['update-available','update-downloaded']) {
      for (const listener of updater.listeners(event)) await listener({ version: '2.0.0' });
    }
    assert.deepEqual(calls, mode === 'installer'
      ? { check: 1, download: 1, install: 1, dialog: 2, timers: 2 }
      : { check: 0, download: 0, install: 0, dialog: 0, timers: 0 }, mode);
    assert.equal(updater.autoDownload, false);
    assert.equal(updater.autoInstallOnAppQuit, false);
    app.emit('before-quit');
    await module.exports.checkForUpdates();
    assert.equal(calls.check, mode === 'installer' ? 1 : 0);
  }
});

test('persistent user data remains outside the portable exe and app resources', () => {
  const launcher = read('launcher.cjs');
  const platform = read('platformPaths.cjs');
  assert.match(launcher, /getDesktopDataRoot\(\)/);
  assert.match(launcher, /mkdirSync\(persistentUserData,\s*\{ recursive: true \}\)/);
  assert.match(platform, /KTC-Worker-Management/);
  assert.doesNotMatch(platform, /process\.resourcesPath/);
});

test('export configuration remains a file in persistent userData', () => {
  const launcher = read('launcher.cjs');
  assert.match(launcher, /CONFIG_FILE = path\.join\(app\.getPath\('userData'\), 'excel-export-config\.json'\)/);
  assert.match(launcher, /readConfiguredExportRoot\(\)/);
});

test('misplaced Excel cleanup retains both different and identical same-name files',async()=>{
 const os=require('node:os');const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-excel-cleanup-'));
 try{const {cleanupMisplacedCompanyFiles}=require('../electron/excelPaths.cjs');const source=path.join(temp,'2026','Gia công','A+B test.xlsx');const target=path.join(temp,'2026','12','A+B test.xlsx');
 fs.mkdirSync(path.dirname(source),{recursive:true});fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(source,'old workbook');fs.writeFileSync(target,'new workbook');
 const logs=[];await cleanupMisplacedCompanyFiles(temp,'2026-12-01',async(_,code)=>logs.push(code));assert.equal(fs.readFileSync(source,'utf8'),'old workbook');assert.ok(logs.includes('MISPLACED_AB_KEPT_CONTENT_DIFFERS'));
 fs.writeFileSync(target,'old workbook');await cleanupMisplacedCompanyFiles(temp,'2026-12-01',async(_,code)=>{if(code==='MISPLACED_AB_KEPT_IDENTICAL_COPY')fs.writeFileSync(target,'concurrent replacement');});assert.equal(fs.readFileSync(source,'utf8'),'old workbook');assert.equal(fs.readFileSync(target,'utf8'),'concurrent replacement');
 fs.unlinkSync(target);await cleanupMisplacedCompanyFiles(temp,'2026-12-01');assert.equal(fs.readFileSync(source,'utf8'),'old workbook');
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
