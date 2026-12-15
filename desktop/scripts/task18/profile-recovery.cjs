'use strict';
// Offline, explicit synthetic-root only. Backup immutable DB snapshot and
// exports; recovery never overwrites a live database or a non-acceptance root.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite'),{verify}=require('./verify-snapshot.cjs');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
function rootFor(kind,session){assert.ok(['setup','portable'].includes(kind));assert.match(session,/^[a-f0-9]{32}$/);return path.join(fs.realpathSync.native(os.tmpdir()),'ktc-task18-package-'+kind+'-'+session);}
function safe(p,dir){const s=fs.lstatSync(p);assert.ok(!s.isSymbolicLink()&&(dir?s.isDirectory():s.isFile()&&s.nlink===1));assert.equal(fs.realpathSync.native(p).toLowerCase(),p.toLowerCase());}
function tree(p){safe(p,true);for(const name of fs.readdirSync(p)){const f=path.join(p,name),s=fs.lstatSync(f);if(s.isDirectory())tree(f);else safe(f,false);}}
function withLock(kind,session,fn){
 const root=rootFor(kind,session);safe(root,true);const marker=path.join(root,'acceptance-owner.json');safe(marker,false);const owner=JSON.parse(fs.readFileSync(marker));assert.equal(owner.kind,kind);assert.equal(owner.session,session);assert.equal(owner.schema,1);
 const lock=path.join(root,'acceptance-running.lock');fs.closeSync(fs.openSync(lock,'wx'));
 try{return fn(root,owner);}finally{fs.unlinkSync(lock);}
}
function snapshot(dbFile,out){safe(dbFile,false);const db=new DatabaseSync(dbFile,{readOnly:true});try{db.exec('VACUUM INTO '+ "'"+out.replace(/'/g,"''")+"'");}finally{db.close();}}
function backup(kind,session){return withLock(kind,session,(root,owner)=>{
 const dest=path.join(root,'recovery-backup');fs.mkdirSync(dest);const exports=path.join(root,'exports');tree(exports);
 snapshot(path.join(root,'disposable.sqlite'),path.join(dest,'backup.sqlite'));
 const audit=verify(path.join(dest,'backup.sqlite'),{schema:1,revision:2,identity:owner.id});
 fs.cpSync(exports,path.join(dest,'exports'),{recursive:true,errorOnExist:true,force:false});
 const files={};function collect(d){for(const name of fs.readdirSync(d)){const f=path.join(d,name);if(fs.statSync(f).isDirectory())collect(f);else files[path.relative(dest,f)]=hash(f);}}collect(dest);
 fs.writeFileSync(path.join(dest,'manifest.json'),JSON.stringify({owner,audit,files},null,2),{flag:'wx'});return audit;
 });}
function restore(kind,session){return withLock(kind,session,(root,owner)=>{
 const dest=path.join(root,'recovery-backup');tree(dest);const manifest=JSON.parse(fs.readFileSync(path.join(dest,'manifest.json')));
 assert.deepEqual(manifest.owner,owner);for(const [name,digest] of Object.entries(manifest.files)){const f=path.resolve(dest,name);assert.ok(f.startsWith(dest+path.sep));safe(f,false);assert.equal(hash(f),digest);}
 const source=path.join(dest,'backup.sqlite');const audit=verify(source,{schema:1,revision:2,identity:owner.id});
 const live=path.join(root,'disposable.sqlite'),exports=path.join(root,'exports');safe(live,false);tree(exports);
 for(const suffix of ['-wal','-shm','-journal'])assert.ok(!fs.existsSync(live+suffix),'database sidecar exists');
 const stage=fs.mkdtempSync(path.join(root,'restore-stage-'));fs.copyFileSync(source,path.join(stage,'disposable.sqlite'),fs.constants.COPYFILE_EXCL);fs.cpSync(path.join(dest,'exports'),path.join(stage,'exports'),{recursive:true,errorOnExist:true,force:false});
 const quarantine=fs.mkdtempSync(path.join(root,'recovery-quarantine-'));let movedDb=false,movedExports=false,newDb=false,newExports=false;
 try{
  fs.renameSync(live,path.join(quarantine,'disposable.sqlite'));movedDb=true;
  fs.renameSync(exports,path.join(quarantine,'exports'));movedExports=true;
  fs.renameSync(path.join(stage,'disposable.sqlite'),live);newDb=true;
  fs.renameSync(path.join(stage,'exports'),exports);newExports=true;
  const restored=verify(live,{schema:1,revision:2,identity:owner.id});
  assert.equal(restored.sha256,audit.sha256);
  return {restored,quarantine:path.basename(quarantine)};
 }catch(e){
  if(newExports)fs.renameSync(exports,path.join(stage,'exports'));
  if(newDb)fs.renameSync(live,path.join(stage,'disposable.sqlite'));
  if(movedExports)fs.renameSync(path.join(quarantine,'exports'),exports);
  if(movedDb)fs.renameSync(path.join(quarantine,'disposable.sqlite'),live);
  throw e;
 }
 });}
if(require.main===module){const [op,kind,session]=process.argv.slice(2);assert.ok(['backup','restore'].includes(op));console.log(JSON.stringify((op==='backup'?backup:restore)(kind,session),null,2));}
module.exports={backup,restore,rootFor};
