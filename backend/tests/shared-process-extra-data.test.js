'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseExtraData } = require('../../shared/productionMetricPrimitives.cjs');

test('process extra data accepts objects and JSON objects', () => {
  const value = { grinding_machine_no: 'M01', material_code: 'A', nested: { hours: 2 } };
  assert.strictEqual(parseExtraData(value), value);
  assert.deepEqual(parseExtraData(JSON.stringify(value)), value);
  const copy = parseExtraData(value, true);
  assert.notStrictEqual(copy, value);
  assert.strictEqual(copy.nested, value.nested);
});

test('process extra data rejects non-object or malformed input', () => {
  for (const value of [null, undefined, '', ' ', 'bad', 'null', '[]', '1', [], 1, false]) {
    assert.deepEqual(parseExtraData(value), {});
    assert.deepEqual(parseExtraData(value, true), {});
  }
});
