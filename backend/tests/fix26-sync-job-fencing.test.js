'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const dbPath = require.resolve('../config/db');
const modelPath = require.resolve('../models/syncJobModel');

test('FIX26 stale claim cannot finalize a reclaimed job', async () => {
  const oldDb = require.cache[dbPath];
  const oldModel = require.cache[modelPath];
  let token, attempts = 0, status = 'pending';
  let stale = false;
  const calls = [];
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
    query(sql, params, cb) {
      calls.push({sql, params});
      if (/SELECT \*/.test(sql)) return cb(null, status === 'processing' ? [] : [{id: 7, attempts}]);
      if (/SET status='processing'/.test(sql)) {
        assert.match(sql, /AND attempts=\?/);
        assert.match(sql, /payload_json IS NULL OR JSON_TYPE\(payload_json\) = 'OBJECT'/);
        assert.match(sql, /next_retry_at <= NOW\(\)/);
        token = params[0]; attempts++; status = 'processing';
        return cb(null, {affectedRows: 1});
      }
      if (/locked_at < DATE_SUB/.test(sql)) {
        assert.match(sql, /IF\(attempts>=max_attempts,NULL,NOW\(\)\)/);
        const recovered = status === 'processing' && stale;
        if (recovered) status = 'failed';
        return cb(null, {affectedRows: Number(recovered)});
      }
      assert.match(sql, /status='processing'/);
      assert.match(sql, /JSON_UNQUOTE\(JSON_EXTRACT\(payload_json/);
      const matched = status === 'processing' && params.at(-1) === token;
      if (matched) status = /SET status='success'/.test(sql) ? 'success' : 'failed';
      cb(null, {affectedRows: Number(matched)});
    }
  }};
  delete require.cache[modelPath];
  try {
    const model = require(modelPath);
    const [first] = await model.claimReady();
    assert.equal((await model.claimReady()).length, 0);
    stale = true;
    const [second] = await model.claimReady();
    assert.notEqual(first.claimToken, second.claimToken);
    assert.equal(second.attempts, 2);
    assert.equal((await model.markSuccess(7, first.claimToken)).affectedRows, 0);
    assert.equal((await model.markFailed(7, first.claimToken, 1, Error('old'))).affectedRows, 0);
    assert.equal((await model.markSuccess(7, second.claimToken)).affectedRows, 1);
    assert.equal(status, 'success');
    assert.equal((await model.markFailed(7, second.claimToken, 2, Error('late'))).affectedRows, 0);
  } finally {
    if (oldDb) require.cache[dbPath] = oldDb; else delete require.cache[dbPath];
    if (oldModel) require.cache[modelPath] = oldModel; else delete require.cache[modelPath];
  }
});
