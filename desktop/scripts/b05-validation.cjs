'use strict';
// This validation-only helper deliberately does not import any publication command,
// access repository tokens, contact update feeds or export private signing keys.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
function noPrivateMaterial(bytes, name) {
  // Match a complete PEM key block rather than source code mentioning a header.
  assert(!/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\r\n]+[A-Za-z0-9+/=\r\n]{40,}-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(bytes.toString('utf8')), 'Private key material: '+name);
}
function scan() {
  const files = spawnSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8'});
  assert.equal(files.status,0);
  for(const name of files.stdout.split('\0').filter(Boolean)) {
    if (!/\.(?:cjs|js|json|yml|yaml|pem|key|pfx|p12)$/i.test(name)) continue;
    assert(!/\.(pfx|p12|key)$/i.test(name),'Unexpected tracked private key container: '+name);
    noPrivateMaterial(fs.readFileSync(path.join(root,name)),name);
  }
  console.log('PASS tracked desktop private PEM scan (not historical secret scan)');
}
function pack(profile) {
  assert(['test','production'].includes(profile));
  assert.equal(process.platform,'win32');
  const env={...process.env,KTC_TEST_DISTRIBUTION_REPOSITORY:'ktc-ci-fixture/test-feed',KTC_MAIN_DISTRIBUTION_REPOSITORY:'ktc-ci-fixture/main-feed'};
  for(const p of ['TEST','MAIN']) {
    const key=crypto.generateKeyPairSync('ed25519').publicKey;
    env['KTC_'+p+'_UPDATE_PUBLIC_KEY']=key.export({type:'spki',format:'pem'});
    assert.match(env['KTC_'+p+'_SIGNER_THUMBPRINT']||'',/^[0-9a-f]{40}$/i);
  }
  delete env.GH_TOKEN; delete env.GITHUB_TOKEN;
  delete env.KTC_TEST_UPDATE_PRIVATE_KEY; delete env.KTC_MAIN_UPDATE_PRIVATE_KEY;
  Object.assign(process.env,env);
  const pkgPath=path.join(root,'package.json');
  const original=fs.readFileSync(pkgPath,'utf8'); const pkg=JSON.parse(original);
  if(profile==='test') pkg.version=pkg.version.replace(/-.*/,'')+'-beta.1';
  else pkg.version=pkg.version.replace(/-.*/,'');
  fs.writeFileSync(pkgPath,JSON.stringify(pkg,null,2)+'\n');
  try {
    const cfg=profile==='test'?'electron-builder.test-beta.cjs':'electron-builder.production.cjs';
    const builder=require.resolve('electron-builder/out/cli/cli.js',{paths:[root]});
    const r=spawnSync(process.execPath,[builder,'--config',cfg,'--win','nsis','portable','--x64','--publish','never'],{cwd:root,env,stdio:'inherit'});
    assert.equal(r.status,0,'electron-builder failed');
    const dir=path.join(root,'release');
    const prefix=profile==='test'?'KTC-Production-Control-TEST':'KTC-Production-Control';
    const product=profile==='test'?'KTC Production Control TEST':'KTC Production Control';
    const feed=profile==='test'?'beta':'latest';
    const unpacked=path.join(dir,'win-unpacked');
    const asarPath=path.join(unpacked,'resources','app.asar');
    const asar=require('@electron/asar');
    const read=name=>asar.extractFile(asarPath,path.join(...name.split('/')));
    const embedded=JSON.parse(read('package.json').toString('utf8'));
    const gate=require('./officialPublicationGate.cjs');
    const cfgExpected=require('./publicationConfig.cjs').resolvePublication(profile,env);
    gate.assertPackage(embedded,profile,pkg.version,cfgExpected.publish[0]);
    gate.assertPackagedTrust(embedded,env); gate.assertPackagedRuntime(read);
    assert.deepEqual(embedded.ktcDistributionFeeds,cfgExpected.extraMetadata.ktcDistributionFeeds);
    for(const dep of ['electron-updater','exceljs','jszip','readable-stream']) assert.equal(JSON.parse(read('node_modules/'+dep+'/package.json')).name,dep);
    for(const entry of asar.listPackage(asarPath)) {
      const rel=entry.replace(/^[/\\]+/,'').replace(/\\/g,'/');
      if(/\.(?:cjs|js|json|yml|yaml|pem)$/i.test(rel)) noPrivateMaterial(read(rel),rel);
      assert(!/\.(?:pfx|p12|key)$/i.test(rel),'Private key container in ASAR: '+rel);
    }
    const manifest=path.join(dir,feed+'.yml');
    const info=require('js-yaml').load(fs.readFileSync(manifest,'utf8'));
    const setup=path.join(dir,prefix+'-Setup.exe');
    const portable=path.join(dir,prefix+'.exe');
    const manifestSetup=info.files.find(f=>f.url===path.basename(setup));
    assert(manifestSetup,'Setup missing from manifest');
    const setupBytes=fs.readFileSync(setup);
    assert.equal(manifestSetup.sha512,crypto.createHash('sha512').update(setupBytes).digest('base64'));
    assert.equal(manifestSetup.size,setupBytes.length);
    const sig=require('../electron/windowsSignature.cjs');
    const pin=env[profile==='test'?'KTC_TEST_SIGNER_THUMBPRINT':'KTC_MAIN_SIGNER_THUMBPRINT'];
    const other=env[profile==='test'?'KTC_MAIN_SIGNER_THUMBPRINT':'KTC_TEST_SIGNER_THUMBPRINT'];
    for(const file of [setup,portable,path.join(unpacked,product+'.exe')]) {
      const hash=sig.verifyOfficial(file,pin);
      assert.throws(()=>sig.verifyOfficial(file,other));
      console.log('SYNTHETIC SIGNATURE PASS',path.basename(file),hash);
    }
    const native=spawnSync(path.join(unpacked,product+'.exe'),['-p','process.versions.electron'],{cwd:unpacked,env:{...env,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',timeout:30000});
    assert.equal(native.status,0); assert.match(native.stdout.trim(),/^\d+\.\d+\.\d+$/);
    console.log('PASS synthetic Windows package, ASAR runtime/deps, manifests, pins, native Node runtime; no official signing or installed lifecycle claim.');
  } finally {fs.writeFileSync(pkgPath,original);}
}
if(process.argv[2]==='scan') scan();
else if(process.argv[2]==='package') pack(process.argv[3]);
else throw new Error('Invalid validation operation');
