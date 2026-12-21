'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertTestOnly, isoDateDaysAgo, applySeed, SEED_KEY } = require('../services/testWebAutoSeedService.cjs');

test('auto seed is disabled unless explicitly enabled', () => {
  assert.equal(assertTestOnly({ KTC_ENVIRONMENT: 'test', DB_NAME: 'worker_management_test' }), false);
});

test('auto seed rejects MAIN and non-test databases', () => {
  assert.throws(() => assertTestOnly({ KTC_TEST_AUTO_SEED: 'true', KTC_ENVIRONMENT: 'production', DB_NAME: 'worker_management' }), /TEST environment/);
  assert.throws(() => assertTestOnly({ KTC_TEST_AUTO_SEED: 'true', KTC_ENVIRONMENT: 'test', DB_NAME: 'worker_management' }), /non-TEST database/);
});

test('seed dates cover the seven calendar days ending today', () => {
  const now = new Date('2026-12-21T05:00:00Z');
  assert.equal(isoDateDaysAgo(0, now), '2026-12-21');
  assert.equal(isoDateDaysAgo(6, now), '2026-12-15');
});

test('an existing seed marker causes a rollback and no data writes', async () => {
  const calls = [];
  const connection = {
    beginTransaction: async () => calls.push('begin'),
    execute: async (sql) => {
      calls.push(sql);
      if (sql.includes('INSERT IGNORE INTO master_seed_runs')) return [{ affectedRows: 0 }];
      throw new Error('unexpected write');
    },
    rollback: async () => calls.push('rollback'),
  };
  const result = await applySeed(connection, new Date('2026-12-21T00:00:00Z'));
  assert.deepEqual(result, { applied: false, reason: 'already-applied', seedKey: SEED_KEY });
  assert.equal(calls.at(-1), 'rollback');
});
