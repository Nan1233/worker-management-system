'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
function exists(p){try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
function safe(p,dir){const s=fs.lstatSync(p);assert.ok(!s.isSymbolicLink()&&(dir?s.isDirectory():s.isFile()&&s.nlink===1));const real=fs.realpathSync.native(p);assert.equal(process.platform==='win32'?real.toLowerCase():real,process.platform==='win32'?p.toLowerCase():p);}
function flush(p,directory=false){const fd=fs.openSync(p,directory?'r':'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function syncDir(p){try{flush(p,true);}catch(e){if(process.platform!=='win32'||!['EPERM','EACCES','EINVAL','EISDIR','EBADF'].includes(e.code))throw e;}}
function inventory(p){safe(p,true);const entries=[];function walk(d){for(const name of fs.readdirSync(d).sort()){const f=path.join(d,name),s=fs.lstatSync(f);if(s.isDirectory()){safe(f,true);entries.push([path.relative(p,f),'directory']);walk(f);}else{safe(f,false);entries.push([path.relative(p,f),hash(f)]);}}}walk(p);return Object.fromEntries(entries);}
function durableTree(p){inventory(p);for(const name of fs.readdirSync(p)){const f=path.join(p,name);if(fs.statSync(f).isDirectory())durableTree(f);else flush(f);}syncDir(p);}
function acquire(root){safe(root,true);const legacy=path.join(root,'acceptance-running.lock');assert.ok(!exists(legacy),'legacy lock requires manual review');const file=path.join(root,'acceptance-lock.sqlite');if(exists(file))safe(file,false);for(const suffix of ['-wal','-shm','-journal'])if(exists(file+suffix))safe(file+suffix,false);const db=new DatabaseSync(file);try{db.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');}catch(e){db.close();throw e;}return ()=>{try{db.exec('ROLLBACK');}finally{db.close();}};}
function pending(root){return exists(path.join(root,'restore-intent.json'));}
function restoreJournal(root,owner,verify,fault=()=>{}){
 safe(root,true);const backup=path.join(root,'recovery-backup'),manifestFile=path.join(backup,'manifest.json');safe(manifestFile,false);const manifest=JSON.parse(fs.readFileSync(manifestFile));assert.deepEqual(manifest.owner,owner);
 const actual=inventory(backup);delete actual['manifest.json'];assert.deepEqual(actual,manifest.files);
 const source=path.join(backup,'backup.sqlite'),audit=verify(source,{schema:1,revision:2,identity:owner.id});
 const intent=path.join(root,'restore-intent.json'),stage=path.join(root,'restore-stage'),old=path.join(root,'restore-quarantine');
 const live=path.join(root,'disposable.sqlite'),exports=path.join(root,'exports');
 for(const suffix of ['-wal','-shm','-journal'])assert.ok(!exists(live+suffix),'database sidecar exists');
 const expected={owner,manifestHash:hash(manifestFile)},complete=path.join(root,'restore-complete.json');
 if(exists(complete)){safe(complete,false);assert.ok(!pending(root));assert.deepEqual(JSON.parse(fs.readFileSync(complete)),expected);const restored=verify(live,{schema:1,revision:2,identity:owner.id});assert.equal(restored.sha256,audit.sha256);assert.deepEqual(inventory(exports),inventory(path.join(backup,'exports')));return {restored,quarantine:path.basename(old)};}
 if(!pending(root)){
  safe(live,false);inventory(exports);
  const db=new DatabaseSync(live,{readOnly:true});try{assert.equal(db.prepare('SELECT COUNT(*) AS n FROM acceptance_identity').get().n,1);assert.equal(db.prepare('SELECT id FROM acceptance_identity').get().id,owner.id);assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.ok([1,2].includes(db.prepare('PRAGMA user_version').get().user_version));}finally{db.close();}
  // Before durable intent, staging is disposable and may be rebuilt.
  if(exists(stage)){inventory(stage);fs.rmSync(stage,{recursive:true});}fs.mkdirSync(stage);fs.copyFileSync(source,path.join(stage,'disposable.sqlite'));fault('stage-db');fs.cpSync(path.join(backup,'exports'),path.join(stage,'exports'),{recursive:true});fault('stage-exports');
  assert.deepEqual(inventory(stage),Object.fromEntries(Object.entries(actual).map(([k,v])=>[k==='backup.sqlite'?'disposable.sqlite':k,v])));
  durableTree(stage);if(!exists(old))fs.mkdirSync(old);safe(old,true);assert.equal(fs.readdirSync(old).length,0);syncDir(root);
  const tmp=intent+'.new';if(exists(tmp)){safe(tmp,false);fs.unlinkSync(tmp);}
  fs.writeFileSync(tmp,JSON.stringify(expected),{flag:'wx'});flush(tmp);fs.renameSync(tmp,intent);syncDir(root);fault('intent');
 }else{safe(intent,false);assert.deepEqual(JSON.parse(fs.readFileSync(intent)),expected);}
 safe(stage,true);safe(old,true);
 for(const [name,isDir,check] of [['disposable.sqlite',false,p=>assert.equal(hash(p),audit.sha256)],['exports',true,p=>assert.deepEqual(inventory(p),inventory(path.join(backup,'exports')))]]){
  const target=path.join(root,name),saved=path.join(old,name),next=path.join(stage,name);
  if(!exists(saved)){safe(target,isDir);safe(next,isDir);check(next);fs.renameSync(target,saved);syncDir(root);syncDir(old);fault('quarantine-'+name);}
  else safe(saved,isDir);
  if(!exists(target)){safe(next,isDir);check(next);fs.renameSync(next,target);syncDir(stage);syncDir(root);fault('install-'+name);}
  else{assert.ok(!exists(next),'ambiguous restore state');safe(target,isDir);check(target);}
 }
 const restored=verify(live,{schema:1,revision:2,identity:owner.id});assert.equal(restored.sha256,audit.sha256);fault('verified');
 fs.renameSync(intent,complete);syncDir(root);fault('committed');return {restored,quarantine:path.basename(old)};
}
module.exports={acquire,pending,inventory,durableTree,syncDir,exists,restoreJournal};
