'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const { seedTestManagement, SEED_KEY } = require('../services/testSeedManagement');

const codes = ['GC','MAI','DO','K1','K2','XLBV','EP','CAN','SX3','CVK'];
const env = { KTC_ENVIRONMENT:'test', KTC_TEST_SEED_ENABLED:'true',
  KTC_TEST_SEED_DATABASE:'worker_management_test', DB_NAME:'worker_management_test',
  KTC_TEST_SEED_MANAGEMENT_PASSWORD:'synthetic-test-only-password' };

const lease = {owner:'synthetic-owner',fence:'1'};
function fixture(options = {}) {
  const processes = codes.map((process_code,i) => ({process_code,id:String(100+i*7)}));
  const calls = [], users = [], assignments = [];
  let completed = options.completed || null;
  let pendingUsers = [], pendingAssignments = [], pendingCompleted = null;
  const connection = {
    async query(sql, params = []) {
      calls.push({sql,params});
      if (sql.startsWith('SELECT DATABASE')) return [[{db_name:options.database || env.KTC_TEST_SEED_DATABASE}]];
      if (sql.startsWith('SELECT seed_key FROM ktc_test_seed_leases')) return [[{seed_key:'ktc-test-v1'}]];
      if (sql.startsWith('UPDATE ktc_test_seed_leases')) return [{affectedRows:1}];
      if (sql.startsWith('INSERT INTO ktc_test_seed_runs')) {
        assert.deepEqual(params,[SEED_KEY]); return [{affectedRows:1}];
      }
      if (sql.startsWith('SELECT completed_at')) return [[{completed_at:completed}]];
      if (sql.startsWith('SELECT id, process_code FROM processes')) {
        assert.deepEqual(params,['active',...codes]);
        assert.match(sql,/FOR UPDATE$/);
        return [options.processes ? options.processes(processes) : processes];
      }
      if (sql.startsWith('SELECT id FROM users')) return [options.userConflict ? [{id:9}] : []];
      if (sql.startsWith('SELECT id FROM workers')) return [options.workerConflict ? [{id:9}] : []];
      if (sql.startsWith('INSERT INTO users')) {
        const id = options.badUserId ?? (500+pendingUsers.length);
        pendingUsers.push({id,params});
        return [{insertId:id,affectedRows:1}];
      }
      if (sql.startsWith('INSERT INTO manager_processes')) {
        if (options.failAssignment === pendingAssignments.length+1) throw new Error('synthetic write failure');
        pendingAssignments.push(params);
        return [{affectedRows:1}];
      }
      if (sql.startsWith('UPDATE ktc_test_seed_runs')) {
        assert.deepEqual(params,[SEED_KEY]); pendingCompleted = 'completed'; return [{affectedRows:1}];
      }
      assert.fail('Unexpected SQL: '+sql);
    },
    async beginTransaction(){calls.push({sql:'begin'});},
    async commit(){calls.push({sql:'commit'}); users.push(...pendingUsers); assignments.push(...pendingAssignments); completed=pendingCompleted || completed; pendingUsers=[]; pendingAssignments=[]; pendingCompleted=null;},
    async rollback(){calls.push({sql:'rollback'}); pendingUsers=[]; pendingAssignments=[]; pendingCompleted=null;},
    async release(){calls.push({sql:'release'});}
  };
  return {pool:{getConnection:async()=>connection},calls,users,assignments,get completed(){return completed;}};
}
function assertRollback(f) {
  assert.deepEqual(f.calls.slice(-2).map(c=>c.sql),['rollback','release']);
  assert.equal(f.users.length,0); assert.equal(f.assignments.length,0);
  assert.equal(f.completed,null);
  assert.ok(!f.calls.some(c=>c.sql==='commit'));
}
test('13 accounts, 20 assignments, resolved IDs, bcrypt and repeat skip',async()=>{
  const f=fixture();
  assert.deepEqual(await seedTestManagement(f.pool,env,lease),{status:'completed'});
  assert.equal(f.users.length,13); assert.equal(f.assignments.length,20);
  assert.equal(new Set(f.users.map(u=>u.params[0])).size,13);
  const leads=f.users.filter(u=>u.params[3]==='lead');
  const managers=f.users.filter(u=>u.params[3]==='manager');
  assert.equal(leads.length,10); assert.equal(managers.length,3);
  for (const u of f.users) {
    assert.equal(u.params[4],'active');
    assert.equal(bcrypt.getRounds(u.params[1]),10);
    assert.notEqual(u.params[1],env.KTC_TEST_SEED_MANAGEMENT_PASSWORD);
    assert.ok(await bcrypt.compare(env.KTC_TEST_SEED_MANAGEMENT_PASSWORD,u.params[1]));
  }
  for (const [i,code] of codes.entries()) {
    const lead=leads.find(u=>u.params[0]==='test_lead_'+code.toLowerCase());
    assert.ok(lead);
    assert.deepEqual(f.assignments.filter(a=>a[0]===lead.id),[[lead.id,100+i*7]]);
  }
  for (const [i,indices] of [[0,[0,1,2,3]],[1,[4,5,6]],[2,[7,8,9]]]) {
    const manager=managers.find(u=>u.params[0]==='test_manager_0'+(i+1));
    assert.ok(manager);
    assert.deepEqual(f.assignments.filter(a=>a[0]===manager.id),indices.map(j=>[manager.id,100+j*7]));
  }
  assert.equal(new Set(f.assignments.map(a=>a.join(':'))).size,20);
  assert.ok(f.calls.findIndex(c=>c.sql.startsWith('UPDATE ktc_test_seed_runs')) < f.calls.findIndex(c=>c.sql==='commit'));
  const before=f.calls.length;
  assert.deepEqual(await seedTestManagement(f.pool,env,lease),{status:'already_completed'});
  assert.equal(f.users.length,13); assert.equal(f.assignments.length,20);
  assert.ok(!f.calls.slice(before).some(c=>/INSERT INTO (users|manager_processes)/.test(c.sql)));
});
for (const [name,options,error] of [
  ['missing process',{processes:p=>p.slice(1)},/PROCESS_MISSING/],
  ['duplicate code',{processes:p=>[...p,p[0]]},/PROCESS_DUPLICATE/],
  ['duplicate process ID',{processes:p=>p.map((r,i)=>i===1?{...r,id:p[0].id}:r)},/PROCESS_DUPLICATE/],
  ['username conflict',{userConflict:true},/IDENTITY_CONFLICT/],
  ['worker code conflict',{workerConflict:true},/IDENTITY_CONFLICT/],
  ['unsafe process ID',{processes:p=>p.map((r,i)=>i===0?{...r,id:'9007199254740993'}:r)},/INVALID_ID/],
  ['unsafe user ID',{badUserId:9007199254740992},/INVALID_ID/],
  ['partial assignment failure',{failAssignment:2},/synthetic write failure/]
]) test(name+' rolls back',async()=>{
  const f=fixture(options);
  await assert.rejects(seedTestManagement(f.pool,env,lease),error);
  assertRollback(f);
  if (!options.badUserId && !options.failAssignment) assert.ok(!f.calls.some(c=>c.sql.startsWith('INSERT INTO users')));
});
test('invalid passwords rejected before account writes',async()=>{
  for(const password of [undefined,'','short',' leading-space-password','x'.repeat(73),'é'.repeat(37),'valid-length\0password']){
    const f=fixture();
    await assert.rejects(seedTestManagement(f.pool,{...env,KTC_TEST_SEED_MANAGEMENT_PASSWORD:password},lease),/PASSWORD_INVALID/);
    assertRollback(f);
    assert.ok(!f.calls.some(c=>c.sql.startsWith('INSERT INTO users')));
  }
});
test('MAIN rejected before transaction',async()=>{
  const f=fixture({database:'worker_management'});
  await assert.rejects(seedTestManagement(f.pool,env,lease),/TEST_SEED_DATABASE_MISMATCH/);
  assert.deepEqual(f.calls.map(c=>c.sql),['SELECT DATABASE() AS db_name','release']);
});
