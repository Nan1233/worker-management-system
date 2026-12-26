'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('real TiDB harness verifies target identity and TLS before destructive SQL', () => {
  const source = fs.readFileSync(path.resolve(__dirname, 'integration/harness.js'), 'utf8');
  assert.match(source, /ssl:\s*\{\s*minVersion:\s*'TLSv1\.2',\s*rejectUnauthorized:\s*true\s*\}/);
  assert.match(source, /await safety\.verifyConnectionIdentity\(connection, target\)/);
  assert.match(source, /safety\.assertDestructiveTarget\(target, identity\)[\s\S]*?DROP TABLE IF EXISTS/);
  assert.match(source, /safety\.assertDestructiveTarget\(target, identity\)[\s\S]*?TRUNCATE TABLE/);
  assert.doesNotMatch(source, /connection\.query\(\s*`CREATE DATABASE/i);
  assert.doesNotMatch(source, /connection\.query\(\s*`DROP DATABASE/i);
});
