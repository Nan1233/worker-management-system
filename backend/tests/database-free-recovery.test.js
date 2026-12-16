const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const zlib=require('node:zlib');
const {verifyBackupArtifact,SUPPORTED_FORMAT}=require('../services/disasterBackupArtifactService');
const secret='synthetic-fixture-only';
async function fixture(t,{encrypted=true,incomplete=false,mutate=()=>{}}={}){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-recovery-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'fixture.jsonl.gz'+(encrypted?'.enc':''));
 const manifest={format:SUPPORTED_FORMAT,created_at:'2026-12-16T00:00:00Z',database:'synthetic',tables:{reports:{rows:1}},encrypted};
 const snapshot={id:1,sx3_score:null,hours:0,approved_snapshot:{plan:100}};
 const records=[{type:'meta',...manifest,table_count:1},{type:'schema',table:'reports',create_sql:'fixture schema text'},{type:'row',table:'reports',data:snapshot},{type:'table_end',table:'reports',rows:1}];
 if(!incomplete)records.push({type:'end',tables:manifest.tables});
 mutate(records);
 let bytes=zlib.gzipSync(records.map(x=>JSON.stringify(x)).join('\n')+'\n');
 if(encrypted){
  const salt=crypto.randomBytes(16),iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('aes-256-gcm',crypto.scryptSync(secret,salt,32),iv);
  bytes=Buffer.concat([cipher.update(bytes),cipher.final()]);
  await fs.writeFile(file+'.crypto.json',JSON.stringify({algorithm:'aes-256-gcm',kdf:'scrypt',salt:salt.toString('base64'),iv:iv.toString('base64'),auth_tag:cipher.getAuthTag().toString('base64')}));
 }
 const sha256=crypto.createHash('sha256').update(bytes).digest('hex');
 await fs.writeFile(file,bytes);
 await fs.writeFile(file+'.sha256',sha256+'  '+path.basename(file)+'\n');
 await fs.writeFile(file+'.manifest.json',JSON.stringify({...manifest,sha256}));
 return {file,sha256,snapshot};
}
test('valid encrypted and plaintext artifacts produce verification evidence',async t=>{
 for(const encrypted of [true,false]){
  const f=await fixture(t,{encrypted});
  const result=await verifyBackupArtifact(f.file,{encryptionSecret:secret});
  assert.equal(result.success,true);assert.equal(result.sha256,f.sha256);
  assert.equal(result.rowCount,1);assert.equal(result.tableCount,1);
  assert.equal(result.metadata.encrypted,encrypted);
 }
});
test('wrong key and authentication tag reject',async t=>{
 const f=await fixture(t);
 await assert.rejects(verifyBackupArtifact(f.file,{encryptionSecret:'wrong'}));
 const p=f.file+'.crypto.json',m=JSON.parse(await fs.readFile(p,'utf8'));
 const tag=Buffer.from(m.auth_tag,'base64');tag[0]^=1;m.auth_tag=tag.toString('base64');
 await fs.writeFile(p,JSON.stringify(m));
 await assert.rejects(verifyBackupArtifact(f.file,{encryptionSecret:secret}));
});
test('missing artifact, missing manifest and modified bytes reject',async t=>{
 const a=await fixture(t);await fs.unlink(a.file);
 await assert.rejects(verifyBackupArtifact(a.file,{encryptionSecret:secret}),{code:'BACKUP_FILE_UNREADABLE'});
 const b=await fixture(t);await fs.unlink(b.file+'.manifest.json');
 await assert.rejects(verifyBackupArtifact(b.file,{encryptionSecret:secret}),{code:'BACKUP_MANIFEST_INVALID'});
 const c=await fixture(t);await fs.appendFile(c.file,'changed');
 await assert.rejects(verifyBackupArtifact(c.file,{encryptionSecret:secret}),{code:'BACKUP_CHECKSUM_MISMATCH'});
});
test('authenticated but incomplete backup rejects before fixture mutation',async t=>{
 const f=await fixture(t,{incomplete:true});
 const target=structuredClone(f.snapshot);
 await assert.rejects(async()=>{await verifyBackupArtifact(f.file,{encryptionSecret:secret});target.hours=99;},{code:'BACKUP_END_MARKER_INVALID'});
 assert.deepEqual(target,f.snapshot);
});

async function rehash(file){
 const sha256=crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
 await fs.writeFile(file+'.sha256',sha256+'\n');
 const p=file+'.manifest.json',m=JSON.parse(await fs.readFile(p,'utf8'));
 await fs.writeFile(p,JSON.stringify({...m,sha256}));
}
test('truncated ciphertext fails even with recomputed checksums',async t=>{
 const f=await fixture(t);
 const b=await fs.readFile(f.file);
 await fs.writeFile(f.file,b.subarray(0,b.length-8));
 await rehash(f.file);
 await assert.rejects(verifyBackupArtifact(f.file,{encryptionSecret:secret}));
});
test('invalid gzip propagates stream failure',async t=>{
 const f=await fixture(t,{encrypted:false});
 await fs.writeFile(f.file,'not gzip');
 await rehash(f.file);
 await assert.rejects(verifyBackupArtifact(f.file));
});
test('duplicate, missing and out-of-order records fail closed',async t=>{
 for(const [mutate,code] of [
  [r=>r.splice(1,0,r[0]),'BACKUP_DUPLICATE_SECTION'],
  [r=>r.splice(3,1),'BACKUP_TABLE_END_MISSING'],
  [r=>r.push(r[2]),'BACKUP_RECORD_ORDER_INVALID'],
  [r=>r.splice(4,0,r[2]),'BACKUP_RECORD_ORDER_INVALID']
 ]){
  const f=await fixture(t,{mutate});
  await assert.rejects(verifyBackupArtifact(f.file,{encryptionSecret:secret}),{code});
 }
});
test('manifest must include matching checksum and valid counts',async t=>{
 const f=await fixture(t),p=f.file+'.manifest.json';
 const m=JSON.parse(await fs.readFile(p,'utf8'));
 delete m.sha256;await fs.writeFile(p,JSON.stringify(m));
 await assert.rejects(verifyBackupArtifact(f.file,{encryptionSecret:secret}),{code:'BACKUP_MANIFEST_CHECKSUM_MISMATCH'});
});
const {transition,assertCutoverEligibility,cleanupPolicy}=require('../services/disasterRestoreLifecycleService');
test('interrupted restore is not eligible for cutover or automatic deletion',()=>{
 let state={finalState:'PLANNED',restoreId:'fixture'};
 state=transition(state,'VERIFYING_BACKUP');
 state=transition(state,'RESTORING');
 assert.throws(()=>assertCutoverEligibility(state),{code:'CUTOVER_BLOCKED'});
 state=transition(state,'FAILED');
 assert.throws(()=>transition(state,'VERIFIED_NOT_ACTIVATED'),{code:'RESTORE_STATE_TRANSITION_INVALID'});
 assert.equal(cleanupPolicy(state).neverAutoDrop,true);
});

const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
function dryRun(f,id){
 const dir=path.dirname(f.file);
 return exec(process.execPath,[path.resolve(__dirname,'../scripts/disasterRestoreDatabase.js'),'--dry-run','--file',f.file,'--restore-id',id,'--target-db','synthetic_restore'],{cwd:dir,env:{PATH:process.env.PATH,KTC_RESTORE_STATE_DIR:dir,KTC_BACKUP_ENCRYPTION_KEY:secret},timeout:15000});
}
test('real dry-run CLI persists verification evidence and refuses existing state',async t=>{
 const f=await fixture(t);
 await dryRun(f,'roundtrip');
 const p=path.join(path.dirname(f.file),'roundtrip.json'),before=await fs.readFile(p,'utf8'),state=JSON.parse(before);
 assert.equal(state.finalState,'DRY_RUN_VERIFIED');
 assert.equal(state.backupSha256,f.sha256);
 assert.equal(state.backupFormat,SUPPORTED_FORMAT);
 assert.equal(state.cutoverPerformed,false);
 assert.equal(state.schemaReady,false);
 await assert.rejects(dryRun(f,'roundtrip'));
 assert.equal(await fs.readFile(p,'utf8'),before);
 assert.equal((await fs.readdir(path.dirname(p))).some(x=>x.endsWith('.tmp')),false);
});
test('real dry-run CLI failure retains failed evidence without success or temp files',async t=>{
 const f=await fixture(t,{incomplete:true});
 await assert.rejects(dryRun(f,'failed'));
 const dir=path.dirname(f.file),state=JSON.parse(await fs.readFile(path.join(dir,'failed.json'),'utf8'));
 assert.equal(state.finalState,'FAILED');
 assert.equal(state.failureCode,'BACKUP_END_MARKER_INVALID');
 assert.equal(state.cutoverPerformed,false);
 assert.equal(state.completedAt,undefined);
 assert.equal((await fs.readdir(dir)).some(x=>x.endsWith('.tmp')),false);
 await assert.rejects(dryRun(f,'../escape'));
});
