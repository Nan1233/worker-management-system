'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');
const source = fs.readFileSync(require.resolve('../controllers/userCreateController'), 'utf8');
const auth = require('../services/processAuthorizationService');

function fixture(options = {}) {
  const calls = [];
  let state = 'idle';
  const connection = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (/FROM processes/i.test(sql)) return [options.processRows ?? [{ id: 1, in_scope: 1 }]];
      if (/UNION ALL/i.test(sql)) return [options.matches ?? []];
      if (/SELECT id FROM users/i.test(sql)) return [[{ id: 101 }]];
      if (/SELECT id FROM workers/i.test(sql)) return [[{ id: 201 }]];
      if (/INSERT INTO `?users/i.test(sql)) {
        assert.equal(state, 'open'); return [{ affectedRows: 1, insertId: options.fallback ? 0 : 101 }];
      }
      if (/INSERT INTO `?workers/i.test(sql)) {
        assert.equal(state, 'open'); return [{ affectedRows: 1, insertId: options.fallback ? 0 : 201 }];
      }
      if (/INSERT INTO worker_processes/i.test(sql)) {
        assert.equal(state, 'open'); assert.deepEqual(Array.from(params), [201, 1]);
        if (options.failAssignment) throw new Error('fixture failure');
        return [{ affectedRows: 1 }];
      }
      if (/UPDATE users/i.test(sql)) return [{ affectedRows: 1 }];
      throw new Error('Unexpected fixture SQL: ' + sql);
    },
    async beginTransaction() { assert.equal(state, 'idle'); state = 'open'; },
    async commit() { assert.equal(state, 'open'); state = 'committed'; },
    async rollback() { assert.equal(state, 'open'); state = 'rolledback'; },
    async release() { assert.notEqual(state, 'open'); }
  };
  const mod = { exports: {} };
  const fakeRequire = name => {
    if (name === 'bcrypt') return { hash: async (_password, rounds) => { assert.equal(rounds, 10); return 'fixture-hash'; } };
    if (name === 'crypto') return require('node:crypto');
    if (name === '../config/db') return { promise: () => ({ getConnection: async () => connection }) };
    if (name === '../utils/workerProfileCache') return { clearWorkerProfile() {} };
    if (name === '../utils/authUserCache') return { deleteCachedAuthUser() {} };
    if (name === '../services/processAuthorizationService') return auth;
    throw new Error('Unexpected dependency: ' + name);
  };
  vm.runInNewContext(source, { require: fakeRequire, exports: mod.exports, module: mod, process: { env: {} }, console: { error() {}, info() {} } });
  return { calls, state: () => state, async create(overrides = {}, actor = { id: 9, role: 'manager' }) {
    const res = { statusCode: 200, status(n) { this.statusCode = n; return this; }, json(body) { this.body = body; return this; } };
    await mod.exports.createUser({ user: actor, body: { role: 'worker', username: 'fixture', full_name: 'Fixture', worker_code: 'FIXTURE', password: 'fixture-only', process_ids: [1], ...overrides } }, res);
    return res;
  }};
}

test('issue 49: successful scoped create uses five SQL statements and commits correct assignment', async () => {
  const f = fixture(); const r = await f.create();
  assert.equal(r.statusCode, 201); assert.equal(r.body.data.id, 101); assert.equal(r.body.data.worker_id, 201);
  assert.equal(f.calls.length, 5); assert.equal(f.state(), 'committed');
});
test('issue 49: missing insert metadata preserves both identity lookups', async () => {
  const f = fixture({ fallback: true }); const r = await f.create();
  assert.equal(r.statusCode, 201); assert.equal(r.body.data.worker_id, 201);
  assert.equal(f.calls.length, 7);
});
test('issue 49: forbidden and inactive processes cannot write', async () => {
  for (const [processRows, status] of [[[{ id: 1, in_scope: 0 }], 403], [[], 400]]) {
    const f = fixture({ processRows }); const r = await f.create();
    assert.equal(r.statusCode, status); assert.equal(f.calls.length, 1); assert.equal(f.state(), 'idle');
  }
});
test('issue 49: duplicate username wins over duplicate worker code', async () => {
  const f = fixture({ matches: [{ match_kind: 'username', role: 'worker', worker_id: 8, username: 'fixture' }, { match_kind: 'worker_code', worker_code: 'FIXTURE' }] });
  const r = await f.create(); assert.equal(r.statusCode, 409); assert.equal(r.body.code, 'USERNAME_EXISTS'); assert.equal(f.state(), 'idle');
});
test('issue 49: duplicate worker code is rejected', async () => {
  const f = fixture({ matches: [{ match_kind: 'worker_code', worker_code: 'FIXTURE' }] });
  const r = await f.create(); assert.equal(r.statusCode, 409); assert.equal(r.body.code, 'WORKER_CODE_EXISTS'); assert.equal(f.state(), 'idle');
});
test('issue 49: assignment failure rolls back', async () => {
  const f = fixture({ failAssignment: true }); const r = await f.create();
  assert.equal(r.statusCode, 500); assert.equal(f.state(), 'rolledback');
});
test('issue 49: synthetic controller timing (no network or real bcrypt)', async () => {
  const f = fixture(); const samples = [];
  for (let i = 0; i < 20; i++) {
    // Fresh simulated transaction, no real data or connections.
    const instance = i === 0 ? f : fixture();
    const start = performance.now(); const r = await instance.create();
    samples.push(performance.now() - start); assert.equal(r.statusCode, 201);
  }
  const warm = samples.slice(1).sort((a,b) => a-b);
  console.log(JSON.stringify({ type: 'mock-controller-only', first_ms: samples[0], subsequent_p50_ms: warm[Math.ceil(warm.length*.5)-1], subsequent_p95_ms: warm[Math.ceil(warm.length*.95)-1], samples: samples.length }));
});
