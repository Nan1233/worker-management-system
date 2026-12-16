'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {verify}=require('../scripts/task18/run-virtual-updater.cjs');
test('final admission rejects a green marker followed by nonzero exit and rejects leftover scratch',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-exit-test-'));
 try{
  const run=code=>spawnSync(process.execPath,['-e','console.log(JSON.stringify({status:"SIMULATED_SERVICE_PASS",cleanup:"PASS"}));process.exit('+code+')'],{encoding:'utf8'});
  assert.throws(()=>verify(run(1),root),/exit code/);
  assert.throws(()=>verify(run(0),root),/scratch directory/);
  fs.rmSync(root,{recursive:true});
  assert.equal(verify(run(0),root).cleanup,'PASS');
  assert.throws(()=>verify({status:0,signal:null,stdout:'{"status":"SIMULATED_SERVICE_PASS"}'},root),/final PASS/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
