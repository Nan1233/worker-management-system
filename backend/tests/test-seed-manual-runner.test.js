'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runOneTestSeedStep } = require('../scripts/runOneTestSeedStep');

const env = Object.freeze({
  KTC_ENVIRONMENT: 'test',
  KTC_TEST_SEED_ENABLED: 'true',
  KTC_TEST_SEED_DATABASE: 'worker_management_test',
  DB_NAME: 'worker_management_test'
});
function pool(database = 'worker_management_test') {
  let released = 0;
  return {
    getConnection: async () => ({
      query: async sql => {
        assert.match(sql, /SELECT DATABASE\(\)/);
        return [[{ db_name: database }]];
      },
      release: async () => { released++; }
    }),
    get released() { return released; }
  };
}
test('one invocation runs at most one seed checkpoint', async () => {
  const p = pool();
  let calls = 0;
  const result = await runOneTestSeedStep(p, env, async () => {
    calls++;
    return { status: 'partial', stage: 'ktc-test-workers-v1' };
  });
  assert.equal(result.status, 'partial');
  assert.equal(calls, 1);
  assert.equal(p.released, 1);
});
test('completed and busy checkpoint outcomes do not retry', async () => {
  for (const status of ['completed', 'busy']) {
    let calls = 0;
    const result = await runOneTestSeedStep(pool(), env, async () => {
      calls++;
      return { status };
    });
    assert.equal(result.status, status);
    assert.equal(calls, 1);
  }
});
test('rejects MAIN, disabled seed, Cloudflare and database mismatch before mutation', async () => {
  for (const change of [
    { DB_NAME: 'worker_management' },
    { KTC_TEST_SEED_DATABASE: 'worker_management' },
    { KTC_ENVIRONMENT: 'production' },
    { KTC_TEST_SEED_ENABLED: 'false' },
    { KTC_CLOUDFLARE_WORKER: 'true' }
  ]) {
    let calls = 0;
    await assert.rejects(runOneTestSeedStep(pool(), { ...env, ...change },
      async () => { calls++; return { status: 'partial' }; }), /TEST_SEED_RUNNER_GUARD/);
    assert.equal(calls, 0);
  }
  let calls = 0;
  await assert.rejects(runOneTestSeedStep(pool('worker_management'), env,
    async () => { calls++; return { status: 'partial' }; }), /TEST_SEED_DATABASE_MISMATCH/);
  assert.equal(calls, 0);
});
test('rejects unexpected checkpoint status and never loops', async () => {
  let calls = 0;
  await assert.rejects(runOneTestSeedStep(pool(), env, async () => {
    calls++;
    return { status: 'disabled' };
  }), /TEST_SEED_RUNNER_UNEXPECTED_STATUS/);
  assert.equal(calls, 1);
});
test('API startup never imports or invokes TEST seed', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.doesNotMatch(source, /initializeTestSeed\s*\(/);
  assert.doesNotMatch(source, /require\(["']\.\/services\/testSeedStartup["']\)/);
});
test('seed plan continues to exclude CAN and EP', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'services', 'testSeedStartup.js'), 'utf8');
  assert.match(source, /\['CAN','EP'\]/);
});

test('manual runner rejects the Worker global marker before opening a connection', async () => {
  const original = globalThis.__KTC_CLOUDFLARE_WORKER;
  try {
    globalThis.__KTC_CLOUDFLARE_WORKER = true;
    await assert.rejects(runOneTestSeedStep({ getConnection: async () => assert.fail('unexpected DB connection') }, env), /TEST_SEED_RUNNER_GUARD/);
  } finally {
    if (original === undefined) delete globalThis.__KTC_CLOUDFLARE_WORKER;
    else globalThis.__KTC_CLOUDFLARE_WORKER = original;
  }
});
