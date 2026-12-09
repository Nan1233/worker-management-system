'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const safety = require('./integration/tidb-disposable-safety');

const SCHEMA_PRIVILEGES = 'SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, INDEX';

function validEnv(overrides = {}) {
  return {
    KTC_IT_DB_HOST: 'gateway.disposable.example.tidbcloud.com',
    KTC_IT_DB_PORT: '4000',
    KTC_IT_DB_USER: 'ktc_it_runner',
    KTC_IT_DB_PASSWORD: 'test-only-placeholder',
    KTC_IT_DB_NAME: 'ktc_it_ci_test',
    KTC_IT_DB_TLS: 'true',
    KTC_IT_ALLOWED_HOSTS: 'gateway.disposable.example.tidbcloud.com',
    KTC_IT_EXPECTED_HOST: 'gateway.disposable.example.tidbcloud.com',
    KTC_IT_EXPECTED_SERVER_HOSTNAME: 'tidb-node-test-fixture',
    KTC_IT_EXPECTED_DB: 'ktc_it_ci_test',
    KTC_IT_EXPECTED_CLUSTER_ID: '123456789',
    ...overrides
  };
}

function grantRows(database = 'ktc_it_ci_test') {
  return [
    { Grants: "GRANT USAGE ON *.* TO 'ktc_it_runner'@'%'" },
    { Grants: `GRANT ${SCHEMA_PRIVILEGES} ON \`${database}\`.* TO 'ktc_it_runner'@'%'` }
  ];
}

test('accepts only a fully specified disposable TiDB target including DBA cluster ID', () => {
  const target = safety.validateConfig(validEnv());
  assert.equal(target.database, 'ktc_it_ci_test');
  assert.equal(target.expectedClusterId, '123456789');
  assert.equal(safety.isConfigured(validEnv()), true);
});

for (const [name, overrides, message] of [
  ['database prefix', { KTC_IT_DB_NAME: 'worker-management' }, /ktc_it_/],
  ['operational test database', { KTC_IT_DB_NAME: 'worker-management-test', KTC_IT_EXPECTED_DB: 'worker-management-test' }, /ktc_it_/],
  ['missing password', { KTC_IT_DB_PASSWORD: '' }, /PASSWORD/],
  ['TLS disabled', { KTC_IT_DB_TLS: 'false' }, /TLS/],
  ['unapproved host', { KTC_IT_DB_HOST: 'other.example.com', KTC_IT_EXPECTED_HOST: 'other.example.com' }, /not in/],
  ['endpoint identity mismatch', { KTC_IT_EXPECTED_HOST: 'other.example.com' }, /EXPECTED_HOST/],
  ['database identity mismatch', { KTC_IT_EXPECTED_DB: 'ktc_it_other' }, /EXPECTED_DB/],
  ['local host', { KTC_IT_DB_HOST: '127.0.0.1', KTC_IT_EXPECTED_HOST: '127.0.0.1', KTC_IT_ALLOWED_HOSTS: '127.0.0.1' }, /endpoint/],
  ['missing server identity', { KTC_IT_EXPECTED_SERVER_HOSTNAME: '' }, /SERVER_HOSTNAME/],
  ['missing independent cluster identity', { KTC_IT_EXPECTED_CLUSTER_ID: '' }, /EXPECTED_CLUSTER_ID/],
  ['non-numeric cluster identity', { KTC_IT_EXPECTED_CLUSTER_ID: 'cluster-test' }, /EXPECTED_CLUSTER_ID/]
]) {
  test(`rejects unsafe target: ${name}`, () => {
    assert.throws(() => safety.validateConfig(validEnv(overrides)), message);
    assert.equal(safety.isConfigured(validEnv(overrides)), false);
  });
}

test('verifies independent TiDB cluster ID and schema-scoped grants', async () => {
  const target = safety.validateConfig(validEnv());
  const queries = [];
  const connection = {
    async query(sql) {
      queries.push(sql);
      if (sql.startsWith('SELECT DATABASE()')) return [[{
        database_name: target.database,
        server_hostname: target.expectedServerHostname,
        server_version: '8.5.6-TiDB-v8.5.6',
        sql_mode: 'STRICT_TRANS_TABLES'
      }]];
      if (sql.includes('mysql.tidb')) return [[{ cluster_id: target.expectedClusterId }]];
      if (sql.startsWith('SHOW GRANTS')) return [grantRows()];
      throw new Error('Unexpected test query');
    }
  };
  const identity = await safety.verifyConnectionIdentity(connection, target);
  assert.equal(identity.clusterId, target.expectedClusterId);
  assert.equal(identity.grantsVerified, true);
  assert.equal(safety.assertDestructiveTarget(target, identity), true);
  assert.ok(queries.some((sql) => sql.includes('mysql.tidb')));
  assert.ok(queries.includes('SHOW GRANTS FOR CURRENT_USER()'));
});

test('blocks cluster mismatch and missing cluster ID before destructive work', async () => {
  const target = safety.validateConfig(validEnv());
  const makeConnection = (clusterRows) => ({
    async query(sql) {
      if (sql.startsWith('SELECT DATABASE()')) return [[{
        database_name: target.database,
        server_hostname: target.expectedServerHostname,
        server_version: '8.5.6-TiDB-v8.5.6',
        sql_mode: 'STRICT_TRANS_TABLES'
      }]];
      if (sql.includes('mysql.tidb')) return [clusterRows];
      if (sql.startsWith('SHOW GRANTS')) return [grantRows()];
      throw new Error('Unexpected test query');
    }
  });
  await assert.rejects(() => safety.verifyConnectionIdentity(makeConnection([{ cluster_id: '987654321' }]), target), /cluster identity/);
  await assert.rejects(() => safety.verifyConnectionIdentity(makeConnection([]), target), /cluster identity/);
  await assert.rejects(() => safety.verifyConnectionIdentity({
    async query(sql) {
      if (sql.startsWith('SELECT DATABASE()')) return [[{
        database_name: target.database,
        server_hostname: target.expectedServerHostname,
        server_version: '8.5.3-TiDB-v8.5.3',
        sql_mode: 'STRICT_TRANS_TABLES'
      }]];
      if (sql.includes('mysql.tidb')) throw new Error('unsupported');
      throw new Error('Unexpected test query');
    }
  }, target), /v8.5.6/);
});

test('rejects global, cross-schema, excessive, and grant-option privileges', () => {
  const target = safety.validateConfig(validEnv());
  assert.equal(safety.verifyLimitedGrants(grantRows(), target), true);
  assert.throws(() => safety.verifyLimitedGrants([
    ...grantRows(),
    { Grants: "GRANT SELECT ON *.* TO 'ktc_it_runner'@'%'" }
  ], target), /unsupported, global/);
  assert.throws(() => safety.verifyLimitedGrants([
    { Grants: `GRANT ${SCHEMA_PRIVILEGES} ON \`worker-management\`.* TO 'ktc_it_runner'@'%'` }
  ], target), /outside the approved/);
  assert.throws(() => safety.verifyLimitedGrants([
    { Grants: `GRANT ${SCHEMA_PRIVILEGES} ON \`${target.database}\`.* TO 'ktc_it_runner'@'%' WITH GRANT OPTION` }
  ], target), /unsupported, global/);
  assert.throws(() => safety.verifyLimitedGrants([
    { Grants: `GRANT ALL PRIVILEGES ON \`${target.database}\`.* TO 'ktc_it_runner'@'%'` }
  ], target), /outside the disposable test allowlist/);
});

test('destructive gate requires independent cluster ID and verified scoped grants', () => {
  const target = safety.validateConfig(validEnv());
  const baseIdentity = {
    database: target.database,
    serverHostname: target.expectedServerHostname,
    serverVersion: '8.5.6-TiDB-v8.5.6',
    sqlMode: 'STRICT_TRANS_TABLES',
    clusterId: target.expectedClusterId,
    grantsVerified: true
  };
  assert.equal(safety.assertDestructiveTarget(target, baseIdentity), true);
  assert.throws(() => safety.assertDestructiveTarget(target, { ...baseIdentity, clusterId: '987654321' }), /blocked/);
  assert.throws(() => safety.assertDestructiveTarget(target, { ...baseIdentity, grantsVerified: false }), /blocked/);
});


test('permits only read access to the TiDB cluster identity row outside the disposable schema', () => {
  const target = safety.validateConfig(validEnv());
  const rows = [...grantRows(), { Grants: "GRANT SELECT ON mysql.tidb TO 'ktc_it_runner'@'%'" }];
  assert.equal(safety.verifyLimitedGrants(rows, target), true);
  assert.throws(() => safety.verifyLimitedGrants([
    ...grantRows(), { Grants: "GRANT SELECT ON mysql.user TO 'ktc_it_runner'@'%'" }
  ], target), /unsupported, global/);
});



test('rejects missing minimum privileges and refuses unnecessary ALTER grants', () => {
  const target = safety.validateConfig(validEnv());
  for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'INDEX']) {
    const rows = [{ Grants: "GRANT USAGE ON *.* TO 'ktc_it_runner'@'%'" },
      { Grants: `GRANT ${SCHEMA_PRIVILEGES.split(', ').filter((item) => item !== privilege).join(', ')} ON \`${target.database}\`.* TO 'ktc_it_runner'@'%'` }];
    assert.throws(() => safety.verifyLimitedGrants(rows, target), new RegExp('minimum schema privilege: ' + privilege));
  }
  for (const privilege of ['ALTER']) {
    assert.throws(() => safety.verifyLimitedGrants([
      ...grantRows(), { Grants: `GRANT ${privilege} ON \`${target.database}\`.* TO 'ktc_it_runner'@'%'` }
    ], target), /outside the disposable test allowlist/);
  }
});

test('rejects grant-option suffixes on USAGE and mysql.tidb exception grants', () => {
  const target = safety.validateConfig(validEnv());
  assert.throws(() => safety.verifyLimitedGrants([
    { Grants: "GRANT USAGE ON *.* TO 'ktc_it_runner'@'%' WITH GRANT OPTION" },
    ...grantRows().slice(1)
  ], target), /unsupported, global/);
  assert.throws(() => safety.verifyLimitedGrants([
    ...grantRows(), { Grants: "GRANT SELECT ON mysql.tidb TO 'ktc_it_runner'@'%' WITH GRANT OPTION" }
  ], target), /unsupported, global/);
});

test('rejects SQL modes that make quote and escape parsing ambiguous', async () => {
  const target = safety.validateConfig(validEnv());
  const connection = {
    async query(sql) {
      if (sql.startsWith('SELECT DATABASE()')) return [[{
        database_name: target.database,
        server_hostname: target.expectedServerHostname,
        server_version: '8.5.6-TiDB-v8.5.6',
        sql_mode: 'STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES'
      }]];
      throw new Error('identity mode must fail before cluster/grant queries');
    }
  };
  await assert.rejects(() => safety.verifyConnectionIdentity(connection, target), /Unsupported TiDB SQL mode/);
  const ansiQuotesConnection = {
    async query(sql) {
      if (sql.startsWith('SELECT DATABASE()')) return [[{
        database_name: target.database,
        server_hostname: target.expectedServerHostname,
        server_version: '8.5.6-TiDB-v8.5.6',
        sql_mode: 'STRICT_TRANS_TABLES,ANSI_QUOTES'
      }]];
      throw new Error('identity mode must fail before cluster/grant queries');
    }
  };
  await assert.rejects(() => safety.verifyConnectionIdentity(ansiQuotesConnection, target), /Unsupported TiDB SQL mode/);
});
