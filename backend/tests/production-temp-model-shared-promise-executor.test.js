'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { query } = require('../models/productionTempModelShared');
const db = require('../config/db');

test.after(async () => { if (typeof db.closePool === 'function') await db.closePool(); });

test('shared model query settles with a promise-only connection and returns its rows', async () => {
  let calls = 0;
  const connection = {
    query: async (sql, params) => {
      calls += 1;
      assert.equal(sql, 'SELECT ? AS value');
      assert.deepEqual(params, [7]);
      return [[{ value: 7 }], []];
    }
  };
  assert.deepEqual(await query(connection, 'SELECT ? AS value', [7]), [{ value: 7 }]);
  assert.equal(calls, 1);
});

test('shared model query retains the callback connection path', async () => {
  let calls = 0;
  const connection = {
    promise() { return {}; },
    query(sql, params, callback) {
      calls += 1;
      assert.equal(sql, 'SELECT ? AS value');
      assert.deepEqual(params, [9]);
      callback(null, [{ value: 9 }]);
    }
  };
  assert.deepEqual(await query(connection, 'SELECT ? AS value', [9]), [{ value: 9 }]);
  assert.equal(calls, 1);
});
