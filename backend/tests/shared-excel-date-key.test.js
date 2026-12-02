'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeDateKey, toExcelDate } = require('../../shared/excelDateKey.cjs');

test('Excel date keys preserve date prefixes without timezone conversion', () => {
  assert.equal(normalizeDateKey('2026-11-30T23:59:59Z'), '2026-11-30');
  assert.equal(normalizeDateKey('2024-02-29'), '2024-02-29');
  assert.equal(normalizeDateKey('2026-02-31'), '2026-02-31');
});

test('Excel date keys preserve local Date calendar fields', () => {
  for (let i = 0; i < 1461; i++) {
    const date = new Date(2023, 0, i + 1, 23, 59);
    const expected = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
    assert.equal(normalizeDateKey(date), expected);
    assert.equal(toExcelDate(date).getTime(), new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime());
  }
});

test('Excel date conversion retains legacy rollover and empty-value behavior', () => {
  assert.equal(toExcelDate('2026-02-31').getTime(), new Date(2026, 1, 31).getTime());
  assert.equal(toExcelDate('2026-11-30T23:59:59Z').getTime(), new Date(2026, 10, 30).getTime());
  for (const value of [null, undefined, '', false, 0, 'bad', new Date(NaN)]) {
    assert.equal(normalizeDateKey(value), '');
    assert.equal(toExcelDate(value), null);
  }
});
