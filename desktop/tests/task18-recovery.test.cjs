'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{randomBytes}=require('node:crypto'),{DatabaseSync}=require('node:sqlite');
const {createAcceptance}=require('../electron/task18Acceptance.cjs'),{backup,restore,rootFor}=require('../scripts/task18/profile-recovery.cjs'),{verify}=require('../scripts/task18/verify-snapshot.cjs');
const path=require('node:path');
test('migration fault rolls back; upgrade and restore preserve identity, count, NULL/0 and history',async()=>{
 const kind='setup',session=randomBytes(16).toString('hex'),opts={persistent:true,kind,session};
 const root=rootFor(kind,session);let a;
 try{
  a=createAcceptance(opts);const identity=a.identity.id;await a.listen();await a.close();a=null;
  const file=path.join(root,'disposable.sqlite');const db=new DatabaseSync(file);
  try{for(let i=0;i<2;i++){const old=new Date(Date.parse('2026-12-14T02:00:00Z')+i*1000).toISOString(),next=new Date(Date.parse(old)+1000).toISOString();db.prepare('INSERT INTO synthetic_mutations VALUES (?,?,?,?,?,?)').run(i+1,18001,190+i,191+i,old,next);db.prepare('UPDATE synthetic_reports SET output=?,revision=?,updated_at=?').run(191+i,i+1,next);}}finally{db.close();}
  verify(file,{schema:1,revision:2,identity});backup(kind,session);
  assert.throws(()=>createAcceptance({...opts,schema:2,phase:'failed-upgrade'}),/TASK18_EXPECTED_MIGRATION_FAILURE/);
  verify(file,{schema:1,revision:2,identity});
  a=createAcceptance({...opts,schema:2,phase:'upgrade'});assert.throws(()=>restore(kind,session));await a.close();a=null;
  verify(file,{schema:2,revision:2,identity});assert.throws(()=>createAcceptance({...opts,schema:1,phase:'rollback'}),/downgrade/);
  restore(kind,session);verify(file,{schema:1,revision:2,identity});
  a=createAcceptance({...opts,phase:'rollback'});assert.equal(a.identity.id,identity);await a.close();a=null;
 }finally{if(a)await a.close();fs.rmSync(root,{recursive:true,force:true});}
});
