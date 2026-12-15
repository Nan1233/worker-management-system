'use strict';
// Linux/Windows compatible integration of actual acceptance API, schema, backup,
// recovery journal and independent SQLite verifier. No Electron/IPC claim.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomBytes}=require('node:crypto'),{spawnSync}=require('node:child_process');
const {createAcceptance}=require('../electron/task18Acceptance.cjs');
const journal=require('../electron/recovery-journal.cjs');
const {backup,restore,rootFor}=require('../scripts/task18/profile-recovery.cjs'),{verify}=require('../scripts/task18/verify-snapshot.cjs');
process.env.KTC_TASK18_RUNTIME_TEST='1';
function opts(){return {persistent:true,kind:'setup',session:randomBytes(16).toString('hex')};}
async function mutate(a,api,revision,token=a.testToken()){
 const expected_updated_at=new Date(Date.parse('2026-12-14T02:00:00Z')+revision*1000).toISOString();
 return a.request(api+'/production/excel-sync',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({changes:[{id:18001,expected_updated_at,patch:{tt_ok:191+revision}}]})});
}
async function seed(o){const a=createAcceptance(o);try{const {apiUrl}=await a.listen();for(let n=0;n<2;n++){const res=await mutate(a,apiUrl,n);assert.equal(res.status,200);assert.equal((await res.json()).succeeded,1);}const replay=await mutate(a,apiUrl,0);assert.equal(replay.status,207);assert.equal((await replay.json()).results[0].code,'STALE_VERSION');fs.writeFileSync(path.join(a.dirs.exports,'fixture.txt'),'baseline export bytes');return {root:a.root,identity:a.identity.id,token:a.testToken()};}finally{await a.close();}}
const clean=o=>fs.rmSync(rootFor(o.kind,o.session),{recursive:true,force:true});
const dbPath=o=>path.join(rootFor(o.kind,o.session),'disposable.sqlite');
function audit(o,schema,revision,identity){return verify(dbPath(o),{schema,revision,identity});}
if(process.argv[2]==='crash-restore'){
 const [kind,session]=process.argv.slice(3),root=rootFor(kind,session),owner=JSON.parse(fs.readFileSync(path.join(root,'acceptance-owner.json')));
 const release=journal.acquire(root);journal.restoreJournal(root,owner,verify,p=>{if(p==='install-disposable.sqlite'){fs.writeFileSync(path.join(root,'kill-witness'),p,{flag:'wx'});process.kill(process.pid,'SIGKILL');}});release();process.exitCode=99;
}else{
 test('actual HTTP writes, migration fault, upgraded token and revision, killed restore, restart',async()=>{
  const o=opts();let a;
  try{
   const seeded=await seed(o);audit(o,1,2,seeded.identity);backup(o.kind,o.session);
   assert.throws(()=>createAcceptance({...o,schema:2,phase:'failed-upgrade'}),/TASK18_EXPECTED_MIGRATION_FAILURE/);audit(o,1,2,seeded.identity);
   a=createAcceptance({...o,schema:2,phase:'upgrade'});const {apiUrl}=await a.listen();assert.notEqual(a.testToken(),seeded.token);assert.equal((await mutate(a,apiUrl,2,seeded.token)).status,401);assert.equal((await mutate(a,apiUrl,2)).status,200);assert.equal((await mutate(a,apiUrl,2)).status,207);a.expireToken();assert.equal((await mutate(a,apiUrl,3)).status,401);fs.writeFileSync(path.join(a.dirs.exports,'fixture.txt'),'upgraded export bytes');await a.close();a=null;
   audit(o,2,3,seeded.identity);
   const child=spawnSync(process.execPath,[__filename,'crash-restore',o.kind,o.session],{encoding:'utf8',timeout:10000});assert.equal(fs.readFileSync(path.join(seeded.root,'kill-witness'),'utf8'),'install-disposable.sqlite');if(process.platform==='win32')assert.ok(child.signal==='SIGKILL'||(Number.isInteger(child.status)&&child.status!==0&&child.status!==99),child.stderr);else assert.equal(child.signal,'SIGKILL',child.stderr);assert.ok(journal.pending(seeded.root));
   assert.throws(()=>createAcceptance({...o,phase:'rollback'}),/restore pending/);
   restore(o.kind,o.session);restore(o.kind,o.session);audit(o,1,2,seeded.identity);
   const quarantine=path.join(seeded.root,'restore-quarantine');verify(path.join(quarantine,'disposable.sqlite'),{schema:2,revision:3,identity:seeded.identity});assert.equal(fs.readFileSync(path.join(quarantine,'exports/fixture.txt'),'utf8'),'upgraded export bytes');
   a=createAcceptance({...o,phase:'rollback'});const restarted=await a.listen();assert.equal(a.identity.id,seeded.identity);const res=await a.request(restarted.apiUrl+'/reports/export-excel/company-data?date=2026-12-14&process_codes=MAI',{headers:{authorization:'Bearer '+a.testToken()}});assert.equal(res.status,200);const rows=(await res.json()).data.processes.MAI.reports;assert.equal(rows.length,1);assert.equal(rows[0].id,18001);assert.equal(rows[0].tt_ok,192);assert.equal(rows[0].deduction_time,0);assert.equal(fs.readFileSync(path.join(a.dirs.exports,'fixture.txt'),'utf8'),'baseline export bytes');
  }finally{if(a)await a.close();clean(o);}
 });
 test('failed non-initial creation must not leave an orphan profile',()=>{const o=opts();try{assert.throws(()=>createAcceptance({...o,phase:'restart'}));assert.equal(fs.existsSync(rootFor(o.kind,o.session)),false);}finally{clean(o);}});
 test('dangling journal marker is fail-closed (does not become absent)',async()=>{const o=opts();try{const s=await seed(o);const marker=path.join(s.root,'restore-intent.json');if(process.platform==='win32'){fs.mkdirSync(marker);}else fs.symlinkSync(path.join(s.root,'missing'),marker);assert.throws(()=>createAcceptance({...o,phase:'restart'}));}finally{clean(o);}});
 for(const point of ['snapshot','exports','prepared','published'])test('backup interrupted at '+point+' is retryable and immutable',async()=>{const o=opts();try{const s=await seed(o);assert.throws(()=>backup(o.kind,o.session,{fault:p=>{if(p===point)throw Error('injected backup failure');}}),/injected backup failure/);assert.equal(fs.existsSync(path.join(s.root,'recovery-backup')),point==='published');const first=backup(o.kind,o.session);assert.equal(first.identity,s.identity);assert.equal(backup(o.kind,o.session).sha256,first.sha256);audit(o,1,2,s.identity);}finally{clean(o);}});
 test('foreign identity or tampered backup cannot replace the live data',async()=>{const o=opts();try{const s=await seed(o);backup(o.kind,o.session);const marker=path.join(s.root,'recovery-backup/manifest.json'),manifest=JSON.parse(fs.readFileSync(marker));manifest.owner.id=randomBytes(16).toString('hex');fs.writeFileSync(marker,JSON.stringify(manifest));assert.throws(()=>restore(o.kind,o.session));audit(o,1,2,s.identity);assert.equal(fs.readFileSync(path.join(s.root,'exports/fixture.txt'),'utf8'),'baseline export bytes');}finally{clean(o);}});
 test('unsafe database sidecar is rejected before open and offline verification',async()=>{const o=opts();try{const s=await seed(o),side=dbPath(o)+'-wal';fs.mkdirSync(side);assert.throws(()=>createAcceptance({...o,phase:'restart'}));assert.throws(()=>audit(o,1,2,s.identity),/sidecar/);fs.rmdirSync(side);audit(o,1,2,s.identity);}finally{clean(o);}});
}
