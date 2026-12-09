'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('synthetic worker identity matches employee-code login contract', () => {
  const fixture = read('scripts/zero-cost/seed-load-fixture.cjs');
  const login = read('scripts/zero-cost/login-load-fixture.cjs');
  assert.match(fixture, /const code=String\(800000\+i\)/);
  assert.match(fixture, /workers\.push\(\{username:code,workerId:w\.insertId,processId:proc\.id,userId:u\.insertId\}\)/);
  assert.match(login, /fixture\.workers/);
  assert.match(fixture, /Incomplete synthetic process master/);
  assert.match(login, /access_type/);
  assert.match(login, /KTC_LOAD_ORIGIN/);
});
test('write burst must use the real users.id identity and a disposable database', () => {
  const burst = read('scripts/zero-cost/worker-write-burst.cjs');
  assert.match(burst, /Number\(jwt\.id\)!==Number\(identity\.user_id\)/);
  assert.match(burst, /worker_management_staging_local/);
  assert.match(burst, /DISPOSABLE_SYNTHETIC_TEST_ONLY/);
  assert.match(burst, /KTC_LOAD_CONFIRM/);
  assert.match(burst, /const doProcessId=Number\(proc\.id\)/);
  assert.match(burst, /process_id:doProcessId/);
  assert.match(burst, /Number\(r\.process_id\)!==doProcessId/);
  assert.doesNotMatch(burst, /Number\(proc\?\.id\)!==3/);
});
