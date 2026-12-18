'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {verifyOfficial}=require('./windowsSignature.cjs');
function assertOfficialProfile(pkg,env=process.env) {
  if(!['test','production'].includes(pkg.ktcDeploymentEnvironment)||pkg.ktcAcceptanceProfile!==undefined||pkg.ktcTask18Package!==undefined||pkg.ktcTask18Acceptance!==undefined||pkg.ktcStoreDistribution||Object.keys(env).some(k=>k.startsWith('KTC_TASK18_'))) throw new Error('Unofficial updater profile');
}
function assertIdentity(metadata,environment,version,pins,now=Date.now()) {
  const appId=environment==='test'?'vn.ktc.productioncontrol.test':'vn.ktc.productioncontrol';
  if(!['test','production'].includes(environment)||metadata.environment!==environment||metadata.appId!==appId||metadata.version!==version||metadata.acceptance!==false||!Number.isSafeInteger(metadata.expiresAt)||metadata.expiresAt<=now) throw new Error('Invalid installer identity');
  return requireSignerPin(pins,environment);
}
function requireSignerPin(pins,environment) {
  if(!['test','production'].includes(environment)) throw new Error('Invalid signer environment');
  const pin=pins?.[environment],other=pins?.[environment==='test'?'production':'test'];
  if(!/^[a-f0-9]{40}$/i.test(pin||'')||! /^[a-f0-9]{40}$/i.test(other||'')||pin.toUpperCase()===other.toUpperCase()) throw new Error('Missing independent signer pins');
  return pin;
}
function hashFile(file) {
  const fd=fs.openSync(file,'r'),hash=crypto.createHash('sha512'),buffer=Buffer.alloc(1024*1024);
  try {let n;while((n=fs.readSync(fd,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,n));return hash.digest('base64');} finally {fs.closeSync(fd);}
}
function verifyInstaller(file,metadata,environment,version,pins) {
  const pin=assertIdentity(metadata,environment,version,pins);
  if(typeof file!=='string'||!path.isAbsolute(file)||path.extname(file).toLowerCase()!=='.exe')throw new Error('Invalid installer path');
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||(process.platform==='win32'?fs.realpathSync(file).toLowerCase()!==path.resolve(file).toLowerCase():fs.realpathSync(file)!==path.resolve(file))||stat.size!==metadata.size||hashFile(file)!==metadata.sha512)throw new Error('Installer hash or path mismatch');
  verifyOfficial(file,pin);
  const after=fs.lstatSync(file);
  if(!after.isFile()||after.isSymbolicLink()||after.nlink!==1||after.dev!==stat.dev||after.ino!==stat.ino||after.size!==stat.size||after.mtimeMs!==stat.mtimeMs||hashFile(file)!==metadata.sha512)throw new Error('Installer replaced during verification');
  return file;
}
// Only a synchronous, one-shot user-approved invocation may reach the native installer.
function guardInstall(updater,verify) {
  const original=updater.quitAndInstall.bind(updater);
  let permitted=false;
  updater.quitAndInstall=(...args)=>{
    if(!permitted)throw new Error('Installer authorization required');
    permitted=false;
    verify();
    return original(...args);
  };
  updater.autoInstallOnAppQuit=false;
  return ()=>{permitted=true;try{return updater.quitAndInstall(false,true);}finally{permitted=false;}};
}
module.exports={assertOfficialProfile,assertIdentity,verifyInstaller,guardInstall,hashFile,requireSignerPin};
