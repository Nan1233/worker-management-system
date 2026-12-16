'use strict';
// Actual production event handlers, injected Electron boundary only. No installer or update server claim.
const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),Module=require('node:module');
test('actual updater handlers: failed download, retry, defer installation, explicit install and shutdown',async()=>{
 const app=new EventEmitter(),updater=new EventEmitter(),answers=[],dialogs=[];
 app.isPackaged=true;app.getVersion=()=> '1.0.0';app.whenReady=()=>new Promise(()=>{});
 let downloads=0,installs=0,checks=0;
 updater.checkForUpdates=async()=>{checks++;};
 updater.downloadUpdate=async()=>{downloads++;if(downloads===1)throw Error('synthetic download interruption');};
 updater.quitAndInstall=(silent,restart)=>{assert.equal(silent,false);assert.equal(restart,true);installs++;};
 const dialog={showMessageBox:async opts=>{dialogs.push(opts);return {response:answers.shift()??1};}};
 const load=Module._load,filename=require.resolve('../electron/autoUpdate.cjs');
 const portable=process.env.PORTABLE_EXECUTABLE_FILE;delete process.env.PORTABLE_EXECUTABLE_FILE;
 try{
  Module._load=function(id,...args){if(id==='electron')return {app,dialog};if(id==='electron-updater')return {autoUpdater:updater};return load.call(this,id,...args);};
  const actual=require(filename);Module._load=load;
  assert.equal(updater.autoDownload,false);assert.equal(updater.autoInstallOnAppQuit,false);assert.equal(updater.allowDowngrade,false);
  await actual.checkForUpdates();assert.equal(checks,1);
  const available=updater.listeners('update-available')[0],downloaded=updater.listeners('update-downloaded')[0],info={version:'9.9.9-beta.1'};
  answers.push(0,0);await available(info);assert.equal(downloads,1);assert.equal(dialogs.at(-1).type,'warning');
  answers.push(0);await available(info);assert.equal(downloads,2);
  answers.push(1);await downloaded(info);assert.equal(installs,0);
  answers.push(0);await downloaded(info);assert.equal(installs,1);
  app.emit('before-quit');await actual.checkForUpdates();await available(info);await downloaded(info);
  assert.equal(checks,1);assert.equal(downloads,2);assert.equal(installs,1);
  console.log('TASK18_SIMULATED_SERVICE_PASS actual autoUpdate handlers; injected Electron/updater boundaries; no binary download');
 }finally{Module._load=load;delete require.cache[filename];if(portable===undefined)delete process.env.PORTABLE_EXECUTABLE_FILE;else process.env.PORTABLE_EXECUTABLE_FILE=portable;}
});
