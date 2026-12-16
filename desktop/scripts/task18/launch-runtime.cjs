'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),log=path.join(root,'task18-preflight.log');
const append=x=>{fs.appendFileSync(log,String(x)+'\n');console.log(x);};
const env={...process.env};for(const key of ['ELECTRON_SKIP_BINARY_DOWNLOAD','ELECTRON_OVERRIDE_DIST_PATH','ELECTRON_RUN_AS_NODE','ELECTRON_MIRROR','ELECTRON_CUSTOM_DIR','ELECTRON_CUSTOM_FILENAME','ELECTRON_CUSTOM_VERSION']) delete env[key];
function run(exe,args,options={}){
 const result=spawnSync(exe,args,{cwd:root,env,encoding:'utf8',timeout:120000,maxBuffer:16*1024*1024,...options});
 if(options.log)fs.writeFileSync(path.join(root,options.log),(result.stdout||'')+'\n'+(result.stderr||''));
 if(result.error||result.status!==0)throw Error('Process failed: '+path.basename(exe)+' status='+result.status+' '+(result.error?.message||'')+' '+(result.stderr||'').slice(-3000));
 return result;
}
try{
 assert.equal(process.platform,'win32');assert.equal(process.arch,'x64');
 const pkg=require(path.join(root,'package.json')),lock=require(path.join(root,'package-lock.json'));
 const packageFile=require.resolve('electron/package.json',{paths:[root]}),packageRoot=path.dirname(packageFile),installed=require(packageFile);
 assert.equal(installed.version,pkg.devDependencies.electron);assert.equal(installed.version,lock.packages['node_modules/electron'].version);
 append('Electron npm package '+installed.version+'; lifecycle postinstall='+Boolean(installed.scripts?.postinstall)+'; package='+packageRoot);
 // Electron 45 exposes an explicit install-electron CLI. npm ci alone only
 // guarantees the JS wrapper, not its downloaded executable.
 const installer=path.resolve(packageRoot,installed.bin['install-electron']);
 assert.equal(path.dirname(installer),packageRoot);assert.ok(fs.statSync(installer).isFile());
 run(process.execPath,[installer],{log:'task18-electron-install.log'});
 const executable=require(packageRoot);
 assert.equal(typeof executable,'string');
 const real=fs.realpathSync(executable),expected=fs.realpathSync(path.join(packageRoot,'dist','electron.exe'));
 assert.equal(real.toLowerCase(),expected.toLowerCase());assert.ok(fs.statSync(real).size>1000000);
 append('Resolved verified executable '+real+' bytes='+fs.statSync(real).size);
 // A separate isolated app confirms real Electron GUI/main runtime and SQLite.
 const smoke=path.join(root,'task18-runtime-smoke.json');
 run(real,[path.join(__dirname,'runtime-smoke.cjs')],{env:{...env,KTC_TASK18_SMOKE_RESULT:smoke},log:'task18-smoke.log'});
 const identity=JSON.parse(fs.readFileSync(smoke,'utf8'));assert.equal(identity.electron,installed.version);assert.equal(identity.sqlite,1);assert.equal(identity.ready,true);append(JSON.stringify(identity));
 if(process.argv.includes('--real-ui')){
  const result=run(real,['.'],{timeout:180000,env:{...env,KTC_TASK18_ACCEPTANCE:'1',KTC_TASK18_RUNTIME_TEST:'1',KTC_TASK18_REAL_UI:'1'}});console.log(result.stdout);console.error(result.stderr);assert.equal((result.stdout.match(/TASK18_REAL_UI_CHILD_PASS/g)||[]).length,1);console.log('TASK18_REAL_UI_EXIT_VERIFIED');return;
 }
 if(process.argv.includes('--source-restart')){
  const restart=run(process.execPath,[path.join(__dirname,'run-virtual-restart.cjs'),real],{timeout:360000});console.log(restart.stdout);console.log('TASK18_SOURCE_RESTART_VERIFIED');return;
 }
 if(process.argv.includes('--preflight-only')){append('TASK18_PREFLIGHT_ONLY_PASS');return;}
 const result=spawnSync(real,['.'],{cwd:root,env:{...env,KTC_TASK18_ACCEPTANCE:'1',KTC_TASK18_RUNTIME_TEST:'1'},encoding:'utf8',timeout:360000,maxBuffer:16*1024*1024});
 fs.writeFileSync(path.join(root,'task18-stdout.log'),result.stdout||'');fs.writeFileSync(path.join(root,'task18-stderr.log'),result.stderr||'');
 if(result.stdout)console.log(result.stdout);if(result.stderr)console.error(result.stderr);
 if(result.error||result.status!==0)throw Error('Electron runtime failed status='+result.status+' '+(result.error?.message||''));
 const evidence=path.join(root,'task18-runtime-evidence'),report=JSON.parse(fs.readFileSync(path.join(evidence,'results.json'),'utf8'));
 if(process.env.KTC_TASK18_VIRTUAL_APPLICATION==='1'){
  assert.equal(report.status,'PASS');assert.equal(report.scope,'ACTUAL_APPLICATION_RUNTIME');assert.equal(report.checks.length,1);assert.equal(report.checks[0].status,'PASS');
  append(JSON.stringify(report));append('TASK18_VIRTUAL_APPLICATION_VERIFIED');return;
 }
 assert.equal(report.status,'PASS');assert.equal(report.checks.length,12);assert.equal(new Set(report.checks.map(x=>x.name)).size,12);assert.ok(report.checks.every(x=>x.status==='PASS'));
 const audit=JSON.parse(fs.readFileSync(path.join(evidence,'database-audit.json'),'utf8'));assert.equal(audit.before.output,190);assert.equal(audit.after.output,192);assert.equal(audit.after.revision,2);assert.equal(audit.mutations.length,2);
 for(const name of ['initial-MAI.xlsx','final-MAI.xlsx'])assert.ok(fs.statSync(path.join(evidence,name)).size>1000);
 append('TASK18_RUNTIME_VERIFIED 12/12');
}catch(e){append(e.stack||e);process.exitCode=1;}
