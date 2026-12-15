'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
function safe(p,dir){const s=fs.lstatSync(p);assert.ok(!s.isSymbolicLink()&&(dir?s.isDirectory():s.isFile()&&s.nlink===1));assert.equal(fs.realpathSync.native(p),p);}
function flush(p){const fd=fs.openSync(p,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function syncDir(p){try{flush(p);}catch(e){if(process.platform!=='win32'||!['EPERM','EACCES','EINVAL','EISDIR','EBADF'].includes(e.code))throw e;}}
function inventory(p){safe(p,true);const out={};function walk(d){for(const name of fs.readdirSync(d).sort()){const f=path.join(d,name),s=fs.lstatSync(f);if(s.isDirectory()){safe(f,true);out[path.relative(p,f)]='directory';walk(f);}else{safe(f,false);out[path.relative(p,f)]=hash(f);}}}walk(p);return out;}
function durableTree(p){inventory(p);for(const name of fs.readdirSync(p)){const f=path.join(p,name);if(fs.statSync(f).isDirectory())durableTree(f);else flush(f);}syncDir(p);}
function acquire(root){safe(root,true);const legacy=path.join(root,'acceptance-running.lock');assert.ok(!fs.existsSync(legacy),'legacy lock requires manual review');const file=path.join(root,'acceptance-lock.sqlite');if(fs.existsSync(file))safe(file,false);const db=new DatabaseSync(file);try{db.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');}catch(e){db.close();throw e;}return ()=>{try{db.exec('ROLLBACK');}finally{db.close();}};}
function pending(root){return fs.existsSync(path.join(root,'restore-intent.json'));}
function restoreJournal(root,owner,verify,fault=()=>{}){
 safe(root,true);const backup=path.join(root,'recovery-backup'),manifestFile=path.join(backup,'manifest.json');safe(manifestFile,false);const manifest=JSON.parse(fs.readFileSync(manifestFile));assert.deepEqual(manifest.owner,owner);
 const actual=inventory(backup);delete actual['manifest.json'];assert.deepEqual(actual,manifest.files);
 const source=path.join(backup,'backup.sqlite'),audit=verify(source,{schema:1,revision:2,identity:owner.id});
 const intent=path.join(root,'restore-intent.json'),stage=path.join(root,'restore-stage'),old=path.join(root,'restore-quarantine');
 const live=path.join(root,'disposable.sqlite'),exports=path.join(root,'exports');
 for(const suffix of ['-wal','-shm','-journal'])assert.ok(!fs.existsSync(live+suffix),'database sidecar exists');
 const expected={owner,manifestHash:hash(manifestFile)},complete=path.join(root,'restore-complete.json');
 if(fs.existsSync(complete)){safe(complete,false);assert.ok(!pending(root));assert.deepEqual(JSON.parse(fs.readFileSync(complete)),expected);const restored=verify(live,{schema:1,revision:2,identity:owner.id});assert.equal(restored.sha256,audit.sha256);assert.deepEqual(inventory(exports),inventory(path.join(backup,'exports')));return {restored,quarantine:path.basename(old)};}
 if(!pending(root)){
  safe(live,false);inventory(exports);
  const db=new DatabaseSync(live,{readOnly:true});try{assert.equal(db.prepare('SELECT id FROM acceptance_identity').get().id,owner.id);}finally{db.close();}
  // Fixed staging paths are never discarded if an earlier prepare was interrupted.
  if(fs.existsSync(stage)){inventory(stage);fs.rmSync(stage,{recursive:true});}fs.mkdirSync(stage);fs.copyFileSync(source,path.join(stage,'disposable.sqlite'));fault('stage-db');fs.cpSync(path.join(backup,'exports'),path.join(stage,'exports'),{recursive:true});fault('stage-exports');
  assert.deepEqual(inventory(stage),Object.fromEntries(Object.entries(actual).map(([k,v])=>[k==='backup.sqlite'?'disposable.sqlite':k,v])));
  durableTree(stage);if(!fs.existsSync(old))fs.mkdirSync(old);safe(old,true);assert.equal(fs.readdirSync(old).length,0);syncDir(root);
  const tmp=intent+'.new';if(fs.existsSync(tmp)){safe(tmp,false);fs.unlinkSync(tmp);}
  fs.writeFileSync(tmp,JSON.stringify(expected),{flag:'wx'});flush(tmp);fs.renameSync(tmp,intent);syncDir(root);fault('intent');
 }else{safe(intent,false);assert.deepEqual(JSON.parse(fs.readFileSync(intent)),expected);}
 safe(stage,true);safe(old,true);
 for(const [name,isDir,check] of [['disposable.sqlite',false,p=>assert.equal(hash(p),audit.sha256)],['exports',true,p=>assert.deepEqual(inventory(p),inventory(path.join(backup,'exports')))]]){
  const target=path.join(root,name),saved=path.join(old,name),next=path.join(stage,name);
  if(!fs.existsSync(saved)){safe(target,isDir);safe(next,isDir);check(next);fs.renameSync(target,saved);syncDir(root);syncDir(old);fault('quarantine-'+name);}
  else safe(saved,isDir);
  if(!fs.existsSync(target)){safe(next,isDir);check(next);fs.renameSync(next,target);syncDir(stage);syncDir(root);fault('install-'+name);}
  else{assert.ok(!fs.existsSync(next),'ambiguous restore state');safe(target,isDir);check(target);}
 }
 const restored=verify(live,{schema:1,revision:2,identity:owner.id});assert.equal(restored.sha256,audit.sha256);fault('verified');
 fs.renameSync(intent,complete);syncDir(root);fault('committed');return {restored,quarantine:path.basename(old)};
}
module.exports={acquire,pending,inventory,durableTree,restoreJournal};
