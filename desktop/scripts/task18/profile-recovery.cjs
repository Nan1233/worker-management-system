'use strict';
// Offline, explicit synthetic-root only. Backup immutable DB snapshot and
// exports; recovery never overwrites a live database or a non-acceptance root.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite'),{verify}=require('./verify-snapshot.cjs'),journal=require('../../electron/recovery-journal.cjs');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
function rootFor(kind,session){assert.ok(['setup','portable'].includes(kind));assert.match(session,/^[a-f0-9]{32}$/);const temp=fs.realpathSync.native(os.tmpdir());assert.ok(path.isAbsolute(temp)&&!/^[/\\]{2}/.test(temp));if(process.platform==='win32')assert.equal(path.parse(temp).root.toLowerCase(),path.parse(process.env.SystemRoot||'C:\\Windows').root.toLowerCase());return path.join(temp,'ktc-task18-package-'+kind+'-'+session);}
function safe(p,dir){const s=fs.lstatSync(p);assert.ok(!s.isSymbolicLink()&&(dir?s.isDirectory():s.isFile()&&s.nlink===1));const real=fs.realpathSync.native(p);assert.equal(process.platform==='win32'?real.toLowerCase():real,process.platform==='win32'?p.toLowerCase():p);}
function tree(p){safe(p,true);for(const name of fs.readdirSync(p)){const f=path.join(p,name),s=fs.lstatSync(f);if(s.isDirectory())tree(f);else safe(f,false);}}
function withLock(kind,session,fn){
 const root=rootFor(kind,session);safe(root,true);const marker=path.join(root,'acceptance-owner.json');safe(marker,false);const owner=JSON.parse(fs.readFileSync(marker));assert.equal(owner.kind,kind);assert.equal(owner.session,session);assert.equal(owner.schema,1);
 const release=journal.acquire(root);
 try{return fn(root,owner);}finally{release();}
}
function snapshot(dbFile,out){safe(dbFile,false);for(const suffix of ['-wal','-shm','-journal'])assert.ok(!journal.exists(dbFile+suffix),'database sidecar exists');const db=new DatabaseSync(dbFile,{readOnly:true});try{db.exec('VACUUM INTO '+ "'"+out.replace(/'/g,"''")+"'");}finally{db.close();}}
function backup(kind,session,{fault=()=>{}}={}){return withLock(kind,session,(root,owner)=>{
 assert.ok(!journal.pending(root),'restore pending');
 const dest=path.join(root,'recovery-backup'),stage=path.join(root,'backup-stage'),exports=path.join(root,'exports');
 function validate(folder){
  tree(folder);const manifest=JSON.parse(fs.readFileSync(path.join(folder,'manifest.json')));assert.deepEqual(manifest.owner,owner);
  const files=journal.inventory(folder);delete files['manifest.json'];assert.deepEqual(files,manifest.files);
  return verify(path.join(folder,'backup.sqlite'),{schema:1,revision:2,identity:owner.id});
 }
 if(journal.exists(dest))return validate(dest);
 tree(exports);if(journal.exists(stage)){tree(stage);fs.rmSync(stage,{recursive:true});}fs.mkdirSync(stage);
 snapshot(path.join(root,'disposable.sqlite'),path.join(stage,'backup.sqlite'));fault('snapshot');
 const audit=verify(path.join(stage,'backup.sqlite'),{schema:1,revision:2,identity:owner.id});
 fs.cpSync(exports,path.join(stage,'exports'),{recursive:true,errorOnExist:true,force:false});fault('exports');
 const files=journal.inventory(stage);
 fs.writeFileSync(path.join(stage,'manifest.json'),JSON.stringify({owner,audit,files},null,2),{flag:'wx'});journal.durableTree(stage);fault('prepared');
 validate(stage);fs.renameSync(stage,dest);journal.syncDir(root);fault('published');return audit;
 });}
function restore(kind,session){return withLock(kind,session,(root,owner)=>journal.restoreJournal(root,owner,verify));}
if(require.main===module){const [op,kind,session]=process.argv.slice(2);assert.ok(['backup','restore'].includes(op));console.log(JSON.stringify((op==='backup'?backup:restore)(kind,session),null,2));}
module.exports={backup,restore,rootFor};
