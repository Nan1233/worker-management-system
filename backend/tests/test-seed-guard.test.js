'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { assertTestSeedIdentity } = require('../services/testSeedGuard');

const validEnv = Object.freeze({
  KTC_ENVIRONMENT: 'test',
  KTC_TEST_SEED_ENABLED: 'true',
  KTC_TEST_SEED_DATABASE: 'worker_management_test',
  DB_NAME: 'worker_management_test'
});
function mockConnection(database, state) {
  return {
    query: async sql => {
      state.queries++;
      assert.equal(sql, 'SELECT DATABASE() AS db_name');
      return [[{ db_name: database }]];
    }
  };
}
test('accepts only exact TEST configuration and runtime identity', async () => {
  const state = { queries: 0 };
  assert.equal(await assertTestSeedIdentity(mockConnection('worker_management_test', state), validEnv), 'worker_management_test');
  assert.equal(state.queries, 1);
});
for (const [name, change, code] of [
  ['MAIN environment', { KTC_ENVIRONMENT: 'main' }, 'TEST_SEED_DISABLED'],
  ['production environment', { KTC_ENVIRONMENT: 'production' }, 'TEST_SEED_DISABLED'],
  ['disabled seed', { KTC_TEST_SEED_ENABLED: 'false' }, 'TEST_SEED_DISABLED'],
  ['MAIN DB_NAME', { DB_NAME: 'worker_management' }, 'TEST_SEED_DATABASE_NOT_ALLOWED'],
  ['missing DB_NAME', { DB_NAME: undefined }, 'TEST_SEED_DATABASE_NOT_ALLOWED'],
  ['MAIN seed database', { KTC_TEST_SEED_DATABASE: 'worker_management' }, 'TEST_SEED_DATABASE_NOT_ALLOWED'],
  ['hyphenated seed database', { KTC_TEST_SEED_DATABASE: 'worker-management-test' }, 'TEST_SEED_DATABASE_NOT_ALLOWED'],
  ['missing seed database', { KTC_TEST_SEED_DATABASE: '' }, 'TEST_SEED_DATABASE_NOT_ALLOWED']
]) {
  test('rejects ' + name + ' without querying', async () => {
    const state = { queries: 0 };
    await assert.rejects(assertTestSeedIdentity(mockConnection('worker_management_test', state), { ...validEnv, ...change }), { message: code });
    assert.equal(state.queries, 0);
  });
}
for (const actual of ['worker_management', 'worker-management-test', null, undefined]) {
  test('rejects unexpected runtime database ' + String(actual), async () => {
    const state = { queries: 0 };
    await assert.rejects(assertTestSeedIdentity(mockConnection(actual, state), validEnv), { message: 'TEST_SEED_DATABASE_MISMATCH' });
    assert.equal(state.queries, 1);
  });
}
test('rejects malformed runtime identity rows', async () => {
  for (const rows of [[], [{ db_name: 'worker_management_test' }, { db_name: 'worker_management_test' }]]) {
    const connection = { query: async () => [rows] };
    await assert.rejects(assertTestSeedIdentity(connection, validEnv), { message: 'TEST_SEED_DATABASE_MISMATCH' });
  }
});
