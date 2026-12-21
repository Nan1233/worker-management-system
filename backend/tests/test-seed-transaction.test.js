'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runTestSeedTransaction } = require('../services/testSeedTransaction');
const { provisionTestSeedLedger } = require('../scripts/provisionTestSeedLedger');
const env = { KTC_ENVIRONMENT:'test', KTC_TEST_SEED_ENABLED:'true', KTC_TEST_SEED_DATABASE:'worker-management-test' };
function fixture({name=env.KTC_TEST_SEED_DATABASE, completed=null, conflict=false}={}) {
  const calls=[];
  const connection={
    async query(sql, params) {
      calls.push(sql);
      if(sql.startsWith('SELECT DATABASE')) return [[{db_name:name}]];
      if(sql.includes('FOR UPDATE')) return [[{completed_at:completed}]];
      if(sql.startsWith('INSERT') && conflict) throw new Error('write conflict');
      return [[]];
    },
    async beginTransaction(){calls.push('begin');},
    async commit(){calls.push('commit');},
    async rollback(){calls.push('rollback');},
    async release(){calls.push('release');}
  };
  return {calls,connection,pool:{getConnection:async()=>connection}};
}
test('success uses same connection and commits after ledger update',async()=>{
  const f=fixture();
  assert.deepEqual(await runTestSeedTransaction(f.pool,'v1',async c=>{assert.equal(c,f.connection);f.calls.push('seed');},env),{status:'completed'});
  assert.deepEqual(f.calls.map(s=>s.split(' ')[0]),['SELECT','begin','INSERT','SELECT','seed','UPDATE','commit','release']);
  assert.match(f.calls[3],/FOR UPDATE/);
});
test('completed seed is skipped',async()=>{
  const f=fixture({completed:'2026-12-21'});
  assert.deepEqual(await runTestSeedTransaction(f.pool,'v1',()=>assert.fail('duplicate seed'),env),{status:'already_completed'});
  assert.deepEqual(f.calls.slice(-2),['commit','release']);
});
test('seed failure rolls back',async()=>{
  const f=fixture();
  await assert.rejects(runTestSeedTransaction(f.pool,'v1',async()=>{throw new Error('seed failed');},env),/seed failed/);
  assert.deepEqual(f.calls.slice(-2),['rollback','release']);
  assert.ok(!f.calls.includes('commit'));
});
test('write conflict aborts without callback',async()=>{
  const f=fixture({conflict:true});
  await assert.rejects(runTestSeedTransaction(f.pool,'v1',()=>assert.fail('conflict callback'),env),/write conflict/);
  assert.deepEqual(f.calls.slice(-2),['rollback','release']);
});
test('MAIN rejected before transaction or DDL',async()=>{
  for(const action of [f=>runTestSeedTransaction(f.pool,'v1',()=>assert.fail(),env),f=>provisionTestSeedLedger(f.pool,env)]){
    const f=fixture({name:'worker_management'});
    await assert.rejects(action(f),/TEST_SEED_DATABASE_MISMATCH/);
    assert.deepEqual(f.calls,['SELECT DATABASE() AS db_name','release']);
  }
});
test('provisioning repeats non-destructive DDL',async()=>{
  const f=fixture();
  await provisionTestSeedLedger(f.pool,env);
  await provisionTestSeedLedger(f.pool,env);
  const ddl=f.calls.filter(s=>s.startsWith('CREATE'));
  assert.equal(ddl.length,2);
  assert.equal(ddl[0],ddl[1]);
  assert.match(ddl[0],/^CREATE TABLE IF NOT EXISTS ktc_test_seed_runs/);
  assert.match(ddl[0],/PRIMARY KEY/);
  assert.equal(f.calls.filter(s=>s==='release').length,2);
});
