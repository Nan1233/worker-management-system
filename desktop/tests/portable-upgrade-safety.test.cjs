'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, 'electron', name), 'utf8');

test('portable exe never invokes the installer auto-update flow', async t => {
  const {createUpdaterFixture}=require('./recovery-updater-fixture.cjs');
  for(const mode of ['portable','store','windows-store','unpackaged','acceptance','installer']){
    const f=createUpdaterFixture(t,{mode});
    await Promise.resolve();
    await f.check();await f.available();await f.downloaded();
    assert.deepEqual(Object.fromEntries(['check','download','install','dialog','timers'].map(key=>[key,f.calls[key]])), mode==='installer'
      ? {check:1,download:1,install:1,dialog:2,timers:2}
      : {check:0,download:0,install:0,dialog:0,timers:0}, mode);
    assert.equal(f.updater.autoDownload,false);
    assert.equal(f.updater.autoInstallOnAppQuit,false);
    f.app.emit('before-quit');await f.check();
    assert.equal(f.calls.check,mode==='installer'?1:0);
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
