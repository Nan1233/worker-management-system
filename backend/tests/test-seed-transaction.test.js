'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runTestSeedTransaction } = require('../services/testSeedTransaction');
const { provisionTestSeedLedger } = require('../scripts/provisionTestSeedLedger');
const env = { KTC_ENVIRONMENT:'test', KTC_TEST_SEED_ENABLED:'true', KTC_TEST_SEED_DATABASE:'worker_management_test', DB_NAME:'worker_management_test' };
const lease = {owner:'synthetic-owner',fence:'1'};
function fixture({name=env.KTC_TEST_SEED_DATABASE, completed=null, conflict=false, stale=false,invalidNotification=false}={}) {
  const calls=[];
  const connection={
    async query(sql, params) {
      calls.push(sql);
      if(sql.includes('information_schema.STATISTICS')) return [[...['ktc_test_seed_runs','ktc_test_seed_leases'].map(TABLE_NAME=>({TABLE_NAME,COLUMN_NAME:'seed_key',SEQ_IN_INDEX:1}))]];
      if(sql.includes("TABLE_NAME='notifications'")) return [[{COLUMN_NAME:params[0],COLUMN_TYPE:{link_url:invalidNotification?'varchar(20)':'varchar(1000)',entity_type:'varchar(80)',entity_id:'bigint'}[params[0]],IS_NULLABLE:'YES'}]];
      if(sql.startsWith('SELECT COLUMN_NAME')) return [[{COLUMN_NAME:'write_seq'}]];
      if(sql.startsWith('SELECT COLUMN_TYPE')) return [[{COLUMN_TYPE:'bigint unsigned',IS_NULLABLE:'NO',COLUMN_DEFAULT:'0'}]];
      if(sql.startsWith('SELECT DATABASE')) return [[{db_name:name}]];
      if(sql.includes('ktc_test_seed_leases') && sql.startsWith('SELECT')) return [stale?[]:[{seed_key:'ktc-test-v1'}]];
      if(sql.startsWith('UPDATE ktc_test_seed_leases')) return [{affectedRows:1}];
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
  assert.deepEqual(await runTestSeedTransaction(f.pool,'v1',async c=>{assert.equal(c,f.connection);f.calls.push('seed');},env,lease),{status:'completed'});
  assert.deepEqual(f.calls.map(s=>s.split(' ')[0]),['SELECT','begin','SELECT','SELECT','UPDATE','INSERT','SELECT','seed','UPDATE','commit','release']);
  assert.match(f.calls[6],/FOR UPDATE/);
});
test('completed seed is skipped',async()=>{
  const f=fixture({completed:'2026-12-21'});
  assert.deepEqual(await runTestSeedTransaction(f.pool,'v1',()=>assert.fail('duplicate seed'),env,lease),{status:'already_completed'});
  assert.deepEqual(f.calls.slice(-2),['commit','release']);
});
test('seed failure rolls back',async()=>{
  const f=fixture();
  await assert.rejects(runTestSeedTransaction(f.pool,'v1',async()=>{throw new Error('seed failed');},env,lease),/seed failed/);
  assert.deepEqual(f.calls.slice(-2),['rollback','release']);
  assert.ok(!f.calls.includes('commit'));
});
test('write conflict aborts without callback',async()=>{
  const f=fixture({conflict:true});
  await assert.rejects(runTestSeedTransaction(f.pool,'v1',()=>assert.fail('conflict callback'),env,lease),/write conflict/);
  assert.deepEqual(f.calls.slice(-2),['rollback','release']);
});
test('MAIN rejected before transaction or DDL',async()=>{
  for(const action of [f=>runTestSeedTransaction(f.pool,'v1',()=>assert.fail(),env,lease),f=>provisionTestSeedLedger(f.pool,env)]){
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
  assert.equal(ddl.length,4);
  assert.equal(ddl[0],ddl[2]);
  assert.equal(ddl[1],ddl[3]);
  assert.match(ddl[1],/^CREATE TABLE IF NOT EXISTS ktc_test_seed_leases/);
  assert.match(ddl[0],/^CREATE TABLE IF NOT EXISTS ktc_test_seed_runs/);
  assert.match(ddl[0],/PRIMARY KEY/);
  assert.equal(f.calls.filter(s=>s==='release').length,2);
});

test('missing lease fails before acquiring connection',async()=>{
  const f=fixture();
  await assert.rejects(runTestSeedTransaction(f.pool,'v1',()=>assert.fail(),env),/TEST_SEED_LEASE_REQUIRED/);
  assert.deepEqual(f.calls,[]);
});
test('stale lease rolls back before seed writes',async()=>{
  const f=fixture({stale:true});
  await assert.rejects(runTestSeedTransaction(f.pool,'v1',()=>assert.fail(),env,lease),/TEST_SEED_LEASE_LOST/);
  assert.deepEqual(f.calls.slice(-2),['rollback','release']);
  assert.ok(!f.calls.some(s=>s.startsWith('INSERT')));
});

test('incompatible notification schema fails closed',async()=>{
 const f=fixture({invalidNotification:true});
 await assert.rejects(provisionTestSeedLedger(f.pool,env),/TEST_SEED_NOTIFICATION_SCHEMA_INVALID:link_url/);
 assert.equal(f.calls.at(-1),'release');
});
