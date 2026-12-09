'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { sha256Buffer, verifyStagedWorkbook } = require('../electron/workbookBufferIntegrity.cjs');

const mainSource = fs.readFileSync(path.join(__dirname, '../electron/main.cjs'), 'utf8');

function atomicOverwriteSource() {
  const start = mainSource.indexOf('async function atomicOverwrite(');
  const end = mainSource.indexOf('\nasync function logPendingFiles(', start);
  assert.notEqual(start, -1, 'atomicOverwrite() must exist');
  assert.notEqual(end, -1, 'atomicOverwrite() end boundary must exist');
  return mainSource.slice(start, end);
}

test('sha256Buffer calculates SHA-256 for the supplied workbook buffer', () => {
  const buffer = Buffer.from('disposable-xlsx-buffer');
  const expected = createHash('sha256').update(buffer).digest('hex');
  assert.equal(sha256Buffer(buffer), expected);
});

test('verifyStagedWorkbook accepts an exact staged copy', () => {
  const buffer = Buffer.from('disposable-xlsx-buffer');
  assert.equal(verifyStagedWorkbook(Buffer.from(buffer), buffer.length, sha256Buffer(buffer)), true);
});

test('verifyStagedWorkbook rejects same-length content with a different hash', () => {
  const expected = Buffer.from('disposable-xlsx-buffer-A');
  const changed = Buffer.from('disposable-xlsx-buffer-B');
  assert.equal(expected.length, changed.length);
  assert.equal(verifyStagedWorkbook(changed, expected.length, sha256Buffer(expected)), false);
});

test('verifyStagedWorkbook rejects a length mismatch and non-buffer input', () => {
  const expected = Buffer.from('disposable-xlsx-buffer');
  const hash = sha256Buffer(expected);
  assert.equal(verifyStagedWorkbook(Buffer.from('short'), expected.length, hash), false);
  assert.equal(verifyStagedWorkbook('not-a-buffer', expected.length, hash), false);
});

test('atomicOverwrite computes the expected hash locally before staged verification', () => {
  const source = atomicOverwriteSource();
  const declaration = source.indexOf('const expectedHash = sha256Buffer(buffer);');
  const verification = source.indexOf('verifyStagedWorkbook(staged, buffer.length, expectedHash)');
  assert.notEqual(declaration, -1, 'expectedHash must be declared inside atomicOverwrite()');
  assert.notEqual(verification, -1, 'atomicOverwrite() must verify the staged buffer');
  assert.ok(declaration < verification, 'expectedHash must be initialized before it is used');
  assert.doesNotMatch(source, /!==\s*expectedHash\b/, 'old out-of-scope hash comparison must be removed');
});
