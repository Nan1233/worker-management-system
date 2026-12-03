'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const selection = require('../domain/productionTempApprovalSelection');
const ids = require('../domain/productionTempIdNormalization');
const stamp = '2026-12-03T01:00:00Z';

test('compatibility exports preserve object identity', () => {
  assert.strictEqual(require('../models/productionTempApprovalSelection'), selection);
  assert.strictEqual(require('../models/productionTempIdNormalization'), ids);
});
test('normalization preserves sorted unique positive numeric IDs', () => {
  assert.deepEqual(ids.normalizeIds([4, '2', 1, 4, -1]), [1, 2, 4]);
  assert.deepEqual(ids.normalizeIds(null), []);
});
test('approval rejects unsafe and coerced IDs', () => {
  for (const id of [true, '0x10', '1e2', 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => selection.buildApprovalSelection([id]), /Danh sách báo cáo không hợp lệ/);
  }
});
test('duplicate IDs cannot erase version guards', () => {
  const result = selection.buildApprovalSelection([{ id: 8, expected_updated_at: stamp }, { id: '8' }, 9]);
  assert.deepEqual(result.reportIds, [8, 9]);
  assert.equal(result.expectedById.get(8), stamp);
  assert.throws(() => selection.buildApprovalSelection([{ id: 8, expected_updated_at: stamp }, { id: 8, expected_updated_at: '2026-12-03T02:00:00Z' }]), { code: 'TEMP_REPORT_VERSION_CONFLICT', status: 409 });
});
test('selection rejects missing, wrong or duplicate rows', () => {
  for (const rows of [[{ id: 1 }], [{ id: 1 }, { id: 9 }], [{ id: 1 }, { id: 1 }]]) {
    assert.throws(() => selection.assertApprovalSelectionVisible(rows, [1, 2]), error => error.status === 409 && error.code === 'APPROVAL_SELECTION_STALE' && error.isPublic === true);
  }
  assert.doesNotThrow(() => selection.assertApprovalSelectionVisible([{ id: '2' }, { id: 1 }], [1, 2]));
});
test('version guards are per report and reject invalid or stale timestamps', () => {
  const result = selection.buildApprovalSelection([{ id: 1, expected_updated_at: stamp }, 2]);
  assert.doesNotThrow(() => selection.assertApprovalSelectionVersions([{ id: 1, updated_at: '2026-12-03T01:00:00.000Z' }, { id: 2, updated_at: 'invalid' }], result.expectedById));
  for (const updated_at of ['invalid', null, '2026-12-03T02:00:00Z']) {
    assert.throws(() => selection.assertApprovalSelectionVersions([{ id: 1, updated_at }], result.expectedById), { code: 'TEMP_REPORT_VERSION_CONFLICT', status: 409 });
  }
});
