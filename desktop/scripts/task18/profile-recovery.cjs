'use strict';
// Offline, explicit synthetic-root only. Backup immutable DB snapshot and
// exports; recovery never overwrites a live database or a non-acceptance root.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite'),{verify}=require('./verify-snapshot.cjs'),journal=require('../../electron/recovery-journal.cjs');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
function rootFor(kind,session){assert.ok(['setup','portable'].includes(kind));assert.match(session,/^[a-f0-9]{32}$/);return path.join(fs.realpathSync.native(os.tmpdir()),'ktc-task18-package-'+kind+'-'+session);}
function safe(p,dir){const s=fs.lstatSync(p);assert.ok(!s.isSymbolicLink()&&(dir?s.isDirectory():s.isFile()&&s.nlink===1));assert.equal(fs.realpathSync.native(p).toLowerCase(),p.toLowerCase());}
function tree(p){safe(p,true);for(const name of fs.readdirSync(p)){const f=path.join(p,name),s=fs.lstatSync(f);if(s.isDirectory())tree(f);else safe(f,false);}}
function withLock(kind,session,fn){
 const root=rootFor(kind,session);safe(root,true);const marker=path.join(root,'acceptance-owner.json');safe(marker,false);const owner=JSON.parse(fs.readFileSync(marker));assert.equal(owner.kind,kind);assert.equal(owner.session,session);assert.equal(owner.schema,1);
 const release=journal.acquire(root);
 try{return fn(root,owner);}finally{release();}
}
function snapshot(dbFile,out){safe(dbFile,false);const db=new DatabaseSync(dbFile,{readOnly:true});try{db.exec('VACUUM INTO '+ "'"+out.replace(/'/g,"''")+"'");}finally{db.close();}}
function backup(kind,session){return withLock(kind,session,(root,owner)=>{
 const dest=path.join(root,'recovery-backup');fs.mkdirSync(dest);const exports=path.join(root,'exports');tree(exports);
 snapshot(path.join(root,'disposable.sqlite'),path.join(dest,'backup.sqlite'));
 const audit=verify(path.join(dest,'backup.sqlite'),{schema:1,revision:2,identity:owner.id});
 fs.cpSync(exports,path.join(dest,'exports'),{recursive:true,errorOnExist:true,force:false});
 const files=journal.inventory(dest);
 fs.writeFileSync(path.join(dest,'manifest.json'),JSON.stringify({owner,audit,files},null,2),{flag:'wx'});journal.durableTree(dest);return audit;
 });}
function restore(kind,session){return withLock(kind,session,(root,owner)=>journal.restoreJournal(root,owner,verify));}
if(require.main===module){const [op,kind,session]=process.argv.slice(2);assert.ok(['backup','restore'].includes(op));console.log(JSON.stringify((op==='backup'?backup:restore)(kind,session),null,2));}
module.exports={backup,restore,rootFor};
