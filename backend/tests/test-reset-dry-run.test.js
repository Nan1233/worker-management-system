'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {planTestReset} = require('../services/testResetDryRunPlanner');
const base = () => ({
  database:'worker_management_test',readOnly:true,
  tableCounts:Object.fromEntries([...Array.from({length:46},(_,i)=>'safe_table_'+i),'users','workers','processes','machines','ktc_test_seed_runs','ktc_test_seed_leases'].map(x=>[x,0])),
  foreignKeys:[],seedRuns:[],seedLeases:[],seedWorkerCodeCollisions:[],seedUsernameCollisions:[]
});
test('rejects MAIN and non-readonly inventories',()=>{
  assert.throws(()=>planTestReset({...base(),database:'worker_management'}),/INVENTORY_INVALID/);
  assert.throws(()=>planTestReset({...base(),readOnly:false}),/INVENTORY_INVALID/);
});
test('always dry-run and never authorizes reset even with backup claims',()=>{
  const backup={success:true,database:'worker_management_test',tableCount:52,rowCount:0,sha256:'a'.repeat(64),restoreDrillVerified:true};
  const result=planTestReset(base(),backup);
  assert.equal(result.dryRun,true);assert.equal(result.canExecute,false);
  assert.equal(result.doNotRelease,true);
  assert.ok(result.blockers.includes('OWNER_RESET_APPROVAL_REQUIRED'));
  assert.equal(result.rollback.neverRestoreDirectlyIntoLiveTest,true);
});
test('classifies known masters, identities and ledger',()=>{
  const r=planTestReset(base());
  const get=x=>r.manifest.find(y=>y.table===x).classification;
  assert.equal(get('processes'),'KEEP');
  assert.equal(get('machines'),'KEEP');
  assert.equal(get('workers'),'RESEED');
  assert.equal(get('ktc_test_seed_runs'),'RESET_LEDGER');
  assert.ok(r.blockers.includes('BACKUP_ARTIFACT_NOT_VERIFIED'));
});
test('rejects missing tables and invalid counts',()=>{
  const inv=base();delete inv.tableCounts.safe_table_0;
  assert.throws(()=>planTestReset(inv),/INVENTORY_INCOMPLETE/);
  const bad=base();bad.tableCounts.users=-1;
  assert.throws(()=>planTestReset(bad),/INVENTORY_INCOMPLETE/);
});
test('blocks active ledger and identity collisions',()=>{
  const inv=base();inv.seedLeases=[{seed_key:'ktc-test-v1',expires_at:'2026-12-21'}];inv.seedUsernameCollisions=['9701'];
  const r=planTestReset(inv);
  assert.ok(r.blockers.includes('SEED_LEASE_REQUIRES_QUIESCENCE'));
  assert.ok(r.blockers.includes('SEED_IDENTITY_COLLISIONS_REQUIRE_RECONCILIATION'));
});
