'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const safety = require('./integration/tidb-disposable-safety');

function validEnv(overrides = {}) {
  return {
    KTC_IT_DB_HOST: 'gateway.disposable.example.tidbcloud.com',
    KTC_IT_DB_PORT: '4000',
    KTC_IT_DB_USER: 'ktc_it_runner',
    KTC_IT_DB_PASSWORD: 'not-a-real-secret',
    KTC_IT_DB_NAME: 'ktc_it_ci_20261209',
    KTC_IT_DB_TLS: 'true',
    KTC_IT_ALLOWED_HOSTS: 'gateway.disposable.example.tidbcloud.com',
    KTC_IT_EXPECTED_HOST: 'gateway.disposable.example.tidbcloud.com',
    KTC_IT_EXPECTED_SERVER_HOSTNAME: 'tidb-disposable-node-01',
    KTC_IT_EXPECTED_DB: 'ktc_it_ci_20261209',
    ...overrides
  };
}

test('accepts only a fully specified disposable TiDB target', () => {
  const target = safety.validateConfig(validEnv());
  assert.equal(target.database, 'ktc_it_ci_20261209');
  assert.equal(target.host, 'gateway.disposable.example.tidbcloud.com');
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
  ['missing server identity', { KTC_IT_EXPECTED_SERVER_HOSTNAME: '' }, /SERVER_HOSTNAME/]
]) {
  test(`rejects unsafe target: ${name}`, () => {
    assert.throws(() => safety.validateConfig(validEnv(overrides)), message);
    assert.equal(safety.isConfigured(validEnv(overrides)), false);
  });
}

test('verifies SELECT DATABASE(), TiDB server hostname, and TiDB version', async () => {
  const target = safety.validateConfig(validEnv());
  const connection = {
    async query(sql) {
      assert.match(sql, /SELECT DATABASE\(\)/);
      return [[{
        database_name: target.database,
        server_hostname: target.expectedServerHostname,
        server_version: '8.0.11-TiDB-v8.5.3'
      }]];
    }
  };
  const identity = await safety.verifyConnectionIdentity(connection, target);
  assert.equal(safety.assertDestructiveTarget(target, identity), true);
});

test('blocks destructive work on database, server, or engine identity mismatch', async () => {
  const target = safety.validateConfig(validEnv());
  const connection = { async query() { return [[{
    database_name: 'worker-management-test',
    server_hostname: target.expectedServerHostname,
    server_version: '8.0.11-TiDB-v8.5.3'
  }]]; } };
  await assert.rejects(() => safety.verifyConnectionIdentity(connection, target), /DATABASE/);
  assert.throws(() => safety.assertDestructiveTarget(target, {
    database: target.database, serverHostname: 'unexpected-node', serverVersion: '8.0.11-TiDB-v8.5.3'
  }), /blocked/);
  assert.throws(() => safety.assertDestructiveTarget(target, {
    database: target.database, serverHostname: target.expectedServerHostname, serverVersion: 'MySQL 8.0'
  }), /blocked/);
});
