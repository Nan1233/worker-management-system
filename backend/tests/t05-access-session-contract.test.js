'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { assertActiveAccessSession } = require('../services/refreshSessionService');
const family = '12345678-1234-4234-8234-123456789abc';

test('invalid canonical user IDs and missing session family never query storage', async () => {
  const executor = { query: async () => { assert.fail('invalid identity must not query storage'); } };
  for (const id of [undefined, null, 0, -1, 1.5, 'worker-name', NaN]) {
    assert.equal(await assertActiveAccessSession(id, family, { executor }), false);
  }
  for (const sid of [undefined, null, '', 'invalid']) {
    assert.equal(await assertActiveAccessSession(42, sid, { executor }), false);
  }
});

test('access session lookup binds canonical user and family and requires active unconsumed unexpired generation', async () => {
  let calls = 0;
  const executor = { query: async (sql, params) => {
    calls++;
    assert.deepEqual(params, [42, family]);
    assert.match(sql, /user_id\s*=\s*\?\s+AND family_id\s*=\s*\?/i);
    assert.match(sql, /revoked_at IS NULL/i);
    assert.match(sql, /consumed_at IS NULL/i);
    assert.match(sql, /expires_at\s*>\s*NOW\(\)/i);
    return [[{ id: 7 }], []];
  }};
  assert.equal(await assertActiveAccessSession(42, family, { executor }), true);
  assert.equal(calls, 1);
});

test('no matching active generation denies access; storage failure never grants access', async () => {
  assert.equal(await assertActiveAccessSession(42, family, {
    executor: { query: async () => [[], []] }
  }), false);
  const failure = new Error('synthetic storage failure');
  await assert.rejects(assertActiveAccessSession(42, family, {
    executor: { query: async () => { throw failure; } }
  }), error => error === failure);
});
