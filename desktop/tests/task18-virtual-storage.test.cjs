'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {acquire}=require('../electron/recovery-journal.cjs');
test('actual SQLite recovery lock rejects a competing process and permits retry after release',()=>{
 const root=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'ktc-lock-'));
 const modulePath=require.resolve('../electron/recovery-journal.cjs');
 const child=()=>spawnSync(process.execPath,['-e','const release=require('+JSON.stringify(modulePath)+').acquire(process.argv[1]);release();',root],{encoding:'utf8',timeout:10000});
 let release;
 try{
  release=acquire(root);const blocked=child();assert.equal(blocked.signal,null);assert.notEqual(blocked.status,0);assert.match(blocked.stderr,/locked|busy/i);
  release();release=null;const retried=child();assert.equal(retried.status,0,retried.stderr);
  console.log('TASK18_SOURCE_COMPONENT_PASS cross-process local SQLite lock; not SMB');
 }finally{if(release)release();fs.rmSync(root,{recursive:true,force:true});}
});
