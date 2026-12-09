'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { sha256Buffer, verifyStagedWorkbook } = require('../electron/workbookBufferIntegrity.cjs');

test('sha256Buffer calculates SHA-256 for the supplied workbook buffer', () => {
  const buffer = Buffer.from('disposable-xlsx-buffer');
  assert.equal(sha256Buffer(buffer), createHash('sha256').update(buffer).digest('hex'));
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
