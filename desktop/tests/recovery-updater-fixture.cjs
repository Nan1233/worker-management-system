'use strict';
// Node-only event harness. The native Electron/Windows boundary is deliberately
// simulated here; Authenticode, NSIS and native TOCTOU are separate NOT_RUN gates.
const vm=require('node:vm');
const {EventEmitter}=require('node:events');
const crypto=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {verifyUpdateMetadata,requireTrustKey}=require('../electron/updateMetadataTrust.cjs');
const installer=require('../electron/installerTrust.cjs');
const {createSignedMetadata}=require('../scripts/createSignedUpdateMetadata.cjs');
const {resolveDistributionFeed}=require('../electron/updateChannel.cjs');
const source=fs.readFileSync(path.join(__dirname,'../electron/autoUpdate.cjs'),'utf8');

function createUpdaterFixture(t,{mode='installer',responses=[0,0],environment='test',badConfig=false,badEnvelope=false,replaceOnInstall=false,targetSwap=false}={}) {
  const isTest=environment==='test';
  const pair=crypto.generateKeyPairSync('ed25519'),other=crypto.generateKeyPairSync('ed25519');
  const publicKey=k=>k.publicKey.export({type:'spki',format:'pem'});
  const keys=isTest?{test:publicKey(pair),production:publicKey(other)}:{test:publicKey(other),production:publicKey(pair)};
  const feeds={test:'example/test-feed',production:'example/main-feed'};
  const channel=isTest?'beta':'latest';
  const version=isTest?'1.2.3-beta.2':'1.2.3';
  const artifact=isTest?'KTC-Production-Control-TEST-Setup.exe':'KTC-Production-Control-Setup.exe';
  const pkg={version,ktcOfficialAppId:isTest?'vn.ktc.productioncontrol.test':'vn.ktc.productioncontrol',ktcDeploymentEnvironment:environment,ktcUpdateChannel:channel,ktcDistributionFeeds:feeds,ktcUpdateTrustKeys:keys,ktcUpdateSignerPins:{test:'A'.repeat(40),production:'B'.repeat(40)}};
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-updater-contract-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,artifact);
  fs.writeFileSync(file,'synthetic installer payload');
  const sha512=installer.hashFile(file);
  const info={version,path:artifact,sha512,files:[{url:artifact,sha512,size:fs.statSync(file).size}]};
  const feed=resolveDistributionFeed(environment,channel,feeds);
  let envelope=createSignedMetadata({file,pkg,environment,feed,info,env:{[isTest?'KTC_TEST_UPDATE_PRIVATE_KEY':'KTC_MAIN_UPDATE_PRIVATE_KEY']:pair.privateKey.export({type:'pkcs8',format:'pem'})}});
  if(badEnvelope) envelope={...envelope,signature:Buffer.alloc(64).toString('base64')};
  const installedPkg={...pkg};
  if(mode==='store') installedPkg.ktcStoreDistribution=true;
  if(mode==='acceptance') installedPkg.ktcAcceptanceProfile=true;
  if(badConfig) delete installedPkg.ktcUpdateTrustKeys;
  const calls={check:0,download:0,install:0,dialog:0,timers:0,feed:0,fetch:0,verify:0};
  const app=Object.assign(new EventEmitter(),{isPackaged:mode!=='unpackaged',getVersion:()=>isTest?'1.2.3-beta.1':'1.2.2',whenReady:()=>Promise.resolve(),getPath:()=>dir});
  const updater=Object.assign(new EventEmitter(),{
    installerPath:file,
    setFeedURL(value){calls.feed++;require('node:assert/strict').deepStrictEqual(JSON.parse(JSON.stringify(value)),{provider:'github',owner:feed.owner,repo:feed.repo,channel});},
    async checkForUpdates(){calls.check++;},
    async downloadUpdate(){calls.download++;},
    quitAndInstall(){calls.install++;}
  });
  const timers=()=>{calls.timers++;return{unref(){}};};
  const module={exports:{}};
  const logs=[];
  vm.runInNewContext(source,{
    module,process:{env:mode==='portable'?{PORTABLE_EXECUTABLE_FILE:'fixture.exe'}:{},windowsStore:mode==='windows-store'},
    setTimeout:timers,setInterval:timers,clearTimeout(){},clearInterval(){},
    require(name){
      if(name==='node:path')return path;
      if(name==='electron')return{app,dialog:{async showMessageBox(options){
        // Warning dialogs are not affirmative install/update requests.
        if(options.type==='warning') return {response:0};
        calls.dialog++;
        if(calls.dialog===2&&replaceOnInstall)fs.writeFileSync(file,'changed');
        if(calls.dialog===2&&targetSwap)updater.installerPath=path.join(dir,'other.exe');
        return{response:responses[calls.dialog-1]??1};
      }}};
      if(name==='electron-updater')return{autoUpdater:updater};
      if(name==='../package.json')return installedPkg;
      if(name==='./desktopLog.cjs')return{createDesktopLogger:()=>async(_level,event)=>logs.push(event)};
      if(name==='./updateChannel.cjs')return{resolveDistributionFeed};
      if(name==='./updateMetadataTrust.cjs')return{verifyUpdateMetadata,requireTrustKey,fetchSignedMetadata:async()=>{calls.fetch++;return envelope;}};
      if(name==='./installerTrust.cjs')return{...installer,verifyInstaller(fileName,metadata,env,ver,pins){
        // Real signed metadata identity + file digest checks, simulated native signature boundary.
        calls.verify++;installer.assertIdentity(metadata,env,ver,pins);
        if(fileName!==file||installer.hashFile(fileName)!==metadata.sha512||fs.statSync(fileName).size!==metadata.size)throw new Error('Fixture file changed');
        return fileName;
      }};
      throw new Error('Unexpected import '+name);
    }
  });
  async function emit(event,value){for(const listener of updater.listeners(event))await listener(value);}
  return {calls,updater,app,logs,info,file,check:()=>module.exports.checkForUpdates(),
    available:()=>emit('update-available',info),downloaded:()=>emit('update-downloaded',{version,downloadedFile:file})};
}
module.exports={createUpdaterFixture};
