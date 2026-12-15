'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {requested,createAcceptance}=require('../electron/task18Acceptance.cjs');
const blocked={code:'TASK18_ISOLATION_BLOCKED'};
test('ordinary TEST/production remain unchanged; explicit source or acceptance package only',()=>{
 for(const profile of ['test','production']){
  assert.equal(requested({ktcDeploymentEnvironment:profile},{},true),false);
  assert.throws(()=>requested({ktcDeploymentEnvironment:profile},{KTC_TASK18_ACCEPTANCE:'1'},true),blocked);
 }
 assert.equal(requested({}, {KTC_TASK18_ACCEPTANCE:'1'},false),true);
 assert.throws(()=>requested({ktcAcceptanceProfile:true},{},true),blocked); // legacy package metadata alone is no longer sufficient
});
test('invalid flags, package metadata, and conflicting external configuration fail closed',()=>{
 for(const flag of ['','0','true','production']) assert.throws(()=>requested({}, {KTC_TASK18_ACCEPTANCE:flag},false),blocked);
 assert.throws(()=>requested({ktcAcceptanceProfile:false},{},true),blocked);
 for(const key of ['ktcStoreDistribution','ktcBundledFrontend']) assert.throws(()=>requested({ktcAcceptanceProfile:true,[key]:true},{},true),blocked);
 for(const key of ['KTC_API_URL','KTC_WEB_ORIGIN','KTC_EXPORT_ROOT','KTC_DESKTOP_ENV','KTC_GIA_CONG_SAMPLE_ROOT','KTC_GIA_CONG_SAMPLE_MIRROR','KTC_AUTO_EXCEL_SYNC','KTC_TASK18_ROOT','KTC_TASK18_DATABASE','KTC_TASK18_API','DATABASE_URL','TIDB_DATABASE_URL','MYSQL_URL','DB_HOST','DB_NAME','DB_DATABASE'])
  assert.throws(()=>requested({ktcAcceptanceProfile:true},{[key]:'external'},true),blocked);
});
test('owned loopback API and fresh SQLite identity, reject external origins and missing proof',async()=>{
 const a=createAcceptance(), b=createAcceptance();
 try{
  assert.notEqual(a.root,b.root);assert.notEqual(a.database,b.database);
  assert.throws(()=>a.assertUrl('http://127.0.0.1:1/api/health'),blocked);
  const profile=await a.listen();
  assert.equal(profile.environment,'acceptance');
  const response=await a.request(profile.apiUrl+'/health');
  assert.equal(response.status,200);assert.equal((await response.json()).reportCount,1);
  assert.equal((await fetch(profile.apiUrl+'/health')).status,403);
  assert.equal((await a.request(profile.apiUrl+'/unknown')).status,404);
  for(const u of ['https://ktc-be-test.nan978971.workers.dev/api/health','https://ktc-backend.nan978971.workers.dev/api/health','http://localhost:80/api/health','http://127.0.0.1:1/api/health',profile.frontendUrl+'/outside',profile.apiUrl+'/health#fragment',profile.apiUrl.replace('127.0.0.1','user@127.0.0.1')+'/health'])
   await assert.rejects(a.request(u),blocked);
  const other=await b.listen();await assert.rejects(a.request(other.apiUrl+'/health'),blocked);
  assert.equal(a.assertDatabase(),true);
 }finally{await a.close();await b.close();fs.rmSync(a.root,{recursive:true,force:true});fs.rmSync(b.root,{recursive:true,force:true});}
});
test('canonical storage rejects outside, traversal, symlink/junction and hardlink',async()=>{
 const a=createAcceptance();const outside=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-outside-'));
 try{
  const file=path.join(a.dirs.exports,'ok.xlsx');fs.writeFileSync(file,'synthetic');
  assert.equal(a.assertPath(file),file);a.assertTree(a.dirs.exports);
  assert.throws(()=>a.assertPath(outside),blocked);
  assert.throws(()=>a.assertPath(a.dirs.exports+path.sep+'..'+path.sep+'disposable.sqlite'),blocked);
  assert.throws(()=>a.assertPath('relative.xlsx'),blocked);
  const link=path.join(a.dirs.exports,'escape');fs.symlinkSync(outside,link,process.platform==='win32'?'junction':'dir');
  assert.throws(()=>a.assertTree(a.dirs.exports),blocked);if(process.platform==='win32')fs.rmdirSync(link);else fs.unlinkSync(link);
  const external=path.join(outside,'external.xlsx');fs.writeFileSync(external,'outside');
  const hard=path.join(a.dirs.exports,'hard.xlsx');fs.linkSync(external,hard);
  assert.throws(()=>a.assertPath(hard),blocked);fs.unlinkSync(hard);
  assert.equal(fs.readFileSync(external,'utf8'),'outside');
 }finally{await a.close();fs.rmSync(a.root,{recursive:true,force:true});fs.rmSync(outside,{recursive:true,force:true});}
});
test('launcher isolation precedes profile resolution; real runtime network/storage paths wired',()=>{
 const read=n=>fs.readFileSync(path.join(__dirname,'../electron',n+'.cjs'),'utf8');
 const launcher=read('launcher'),main=read('main');
 assert.ok(launcher.indexOf('acceptance.listen()')<launcher.indexOf('resolveDesktopDeploymentProfile('));
 assert.match(launcher,/acceptanceDeployment \|\| resolveDesktopDeploymentProfile/);
 assert.match(launcher,/!acceptance && !process\.env\.PORTABLE_EXECUTABLE_FILE/);
 assert.match(main,/mirrorRoot = acceptance \|\|/);assert.match(main,/onBeforeRequest/);
 assert.match(main,/if \(!acceptance\) startExcelDbSyncWatcher/);
 assert.match(read('desktopHttpTransport'),/acceptance\.request/);
 assert.match(read('excelExportRoot'),/TASK18 export root mismatch/);
});
