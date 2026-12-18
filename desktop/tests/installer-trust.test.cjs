'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {assertOfficialProfile,assertIdentity,guardInstall,hashFile}=require('../electron/installerTrust.cjs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const pins={test:'A'.repeat(40),production:'B'.repeat(40)};
const metadata={environment:'test',appId:'vn.ktc.productioncontrol.test',version:'1.2.3-beta.1',acceptance:false,expiresAt:Date.now()+60000};
test('installer identity and independent pin',()=>assert.equal(assertIdentity(metadata,'test',metadata.version,pins),pins.test));
test('wrong environment, app ID, version, acceptance and missing pins reject',()=>{
 for(const change of [{environment:'production'},{appId:'vn.ktc.productioncontrol'},{version:'1.2.4'},{acceptance:true},{expiresAt:0}])assert.throws(()=>assertIdentity({...metadata,...change},'test',metadata.version,pins));
 assert.throws(()=>assertIdentity(metadata,'test',metadata.version,{}));
});
test('Task18 flags and runtime variables block official updater',()=>{
 for(const pkg of [{ktcDeploymentEnvironment:'acceptance'},{ktcDeploymentEnvironment:'test',ktcAcceptanceProfile:true},{ktcDeploymentEnvironment:'test',ktcTask18Package:true}])assert.throws(()=>assertOfficialProfile(pkg,{}));
 assert.throws(()=>assertOfficialProfile({ktcDeploymentEnvironment:'test'},{KTC_TASK18_ACCEPTANCE:'1'}));
});
test('direct install blocked and failed recheck never invokes native install',()=>{
 let calls=0,valid=true;
 const updater={quitAndInstall(){calls++;},autoInstallOnAppQuit:true};
 const approve=guardInstall(updater,()=>{if(!valid)throw new Error('changed artifact');});
 assert.equal(updater.autoInstallOnAppQuit,false);
 assert.throws(()=>updater.quitAndInstall());
 valid=false;assert.throws(approve);assert.equal(calls,0);
 valid=true;approve();assert.equal(calls,1);assert.throws(()=>updater.quitAndInstall());
});
test('SHA512 hashes actual bytes and detects replacement',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-hash-'));
 try{const file=path.join(dir,'fixture');fs.writeFileSync(file,'original');assert.equal(hashFile(file),crypto.createHash('sha512').update('original').digest('base64'));const first=hashFile(file);fs.writeFileSync(file,'replaced');assert.notEqual(hashFile(file),first);}finally{fs.rmSync(dir,{recursive:true,force:true});}
});
