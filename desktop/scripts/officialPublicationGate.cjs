'use strict';
const fs = require('node:fs');
const { createSignedMetadata } = require('./createSignedUpdateMetadata.cjs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { validateMain, verifyAssets } = require('./mainPublicationGate.cjs');
const { validateTestPublication } = require('./testPublicationGate.cjs');
const { resolvePublication, resolveTrustConfiguration } = require('./publicationConfig.cjs');
const { ensureBetaManifest } = require('./ensureBetaUpdateManifest.cjs');
const { verifyOfficial, sha256 } = require('./verifyWindowsRelease.cjs');
function assertPackage(pkg, environment, version, feed) {
  if (pkg.version !== version || pkg.ktcDeploymentEnvironment !== environment
      || pkg.ktcOfficialAppId !== (environment==='test'?'vn.ktc.productioncontrol.test':'vn.ktc.productioncontrol')
      || pkg.ktcUpdateChannel !== feed.channel || pkg.ktcStoreDistribution
      || pkg.ktcAcceptanceProfile !== undefined || pkg.ktcTask18Acceptance !== undefined || pkg.ktcTask18Package !== undefined
      || pkg.ktcDistributionFeeds?.[environment] !== feed.owner+'/'+feed.repo) {
    throw new Error('Wrong packaged environment/version/feed or acceptance package');
  }
}
function assertPackagedTrust(pkg, env) {
  const expected = resolveTrustConfiguration(env);
  for (const environment of ['test','production']) {
    if (pkg.ktcUpdateTrustKeys?.[environment] !== expected.ktcUpdateTrustKeys[environment] ||
        pkg.ktcUpdateSignerPins?.[environment] !== expected.ktcUpdateSignerPins[environment]) {
      throw new Error('Packaged trust anchors do not match controlled publication configuration');
    }
  }
}
const runtimeEntries = ['electron/launcher.cjs','electron/autoUpdate.cjs','electron/updateChannel.cjs','electron/updateMetadataTrust.cjs','electron/installerTrust.cjs','electron/windowsSignature.cjs','node_modules/electron-updater/package.json'];
function assertPackagedRuntime(readEntry) {
  for (const name of runtimeEntries) {
    const bytes = readEntry(name);
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error('Missing packaged runtime: '+name);
    if (name.endsWith('/electron-updater/package.json') && JSON.parse(bytes.toString('utf8')).name !== 'electron-updater') throw new Error('Invalid packaged updater dependency');
  }
}
async function publishOfficial(environment) {
  const env = process.env;
  const root = path.resolve(__dirname,'..');
  const directory = path.join(root,'release');
  const version = require('../package.json').version;
  if (!['test','production'].includes(environment)) throw new Error('Invalid official environment');
  const isTest = environment === 'test';
  const feed = resolvePublication(environment,env).publish[0];
  if (isTest) {
    validateTestPublication(env);
    if (env.RELEASE_VERSION !== version) throw new Error('Wrong TEST version');
    await ensureBetaManifest({directory,version,verifyPackaged:true,env});
  } else {
    validateMain(env,version);
    verifyAssets(directory,version,feed);
  }
  const pin = env[isTest?'KTC_TEST_SIGNER_THUMBPRINT':'KTC_MAIN_SIGNER_THUMBPRINT'];
  const other = env[isTest?'KTC_MAIN_SIGNER_THUMBPRINT':'KTC_TEST_SIGNER_THUMBPRINT'];
  if (!/^[a-f0-9]{40}$/i.test(pin || '') || !/^[a-f0-9]{40}$/i.test(other || '') || pin.toUpperCase()===other.toUpperCase()) throw new Error('Independent environment signer pins required');
  const prefix = isTest?'KTC-Production-Control-TEST':'KTC-Production-Control';
  const setup = prefix+'-Setup.exe';
  const app = path.join(directory,'win-unpacked',isTest?'KTC Production Control TEST.exe':'KTC Production Control.exe');
  const resources = path.join(directory,'win-unpacked','resources');
  const asar = path.join(resources,'app.asar');
  if (!fs.statSync(asar,{throwIfNoEntry:false})?.isFile()) throw new Error('Official publication requires app.asar');
  const readEntry = name => require('@electron/asar').extractFile(asar,path.join(...name.split('/')));
  const pkg = JSON.parse(readEntry('package.json').toString('utf8'));
  assertPackagedRuntime(readEntry);
  const expectedFeeds = resolvePublication(environment,env).extraMetadata.ktcDistributionFeeds;
  for (const profile of ['test','production']) {
    if (pkg.ktcDistributionFeeds?.[profile] !== expectedFeeds[profile]) throw new Error('Wrong packaged distribution feeds');
  }
  assertPackage(pkg,environment,version,feed);
  assertPackagedTrust(pkg,env);
  const names = [setup,setup+'.blockmap',isTest?'beta.yml':'latest.yml'];
  if (!isTest) names.push(prefix+'.exe');
  const files = names.map(name=>path.join(directory,name));
  const hashes = files.map(sha256);
  for (const file of [...files.filter(f=>f.endsWith('.exe')),app]) verifyOfficial(file,pin);
  if (files.some((file,i)=>sha256(file)!==hashes[i])) throw new Error('Artifact changed during verification');
  const info = require('js-yaml').load(fs.readFileSync(path.join(directory,isTest?'beta.yml':'latest.yml'),'utf8'));
  const envelope = createSignedMetadata({file:path.join(directory,setup),pkg,environment,feed,info,env});
  const metadataFile = path.join(directory,'ktc-update-trust.json');
  fs.writeFileSync(metadataFile,JSON.stringify(envelope)+'\n',{flag:'wx'});
  if (files.some((file,i)=>sha256(file)!==hashes[i])) throw new Error('Artifact changed after metadata signing');
  files.push(metadataFile);
  const childEnv = {...env};
  delete childEnv.KTC_TEST_UPDATE_PRIVATE_KEY;
  delete childEnv.KTC_MAIN_UPDATE_PRIVATE_KEY;
  // The only official release command is downstream of every check.
  execFileSync('gh',['release','create','v'+version,...files,'--repo',feed.owner+'/'+feed.repo,...(isTest?['--prerelease','--latest=false']:['--latest']),'--title','KTC '+environment+' '+version],{stdio:'inherit',env:childEnv});
}
if(require.main===module) publishOfficial(process.argv[2]).catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={assertPackage,assertPackagedTrust,assertPackagedRuntime};
