'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { executeProductionQualityQuery } = require('../services/chatgptProductionQualityQueries');

function fakeExecutor(rows = [{ report_count: 2, total_ok: 90, total_ng: 3, total_output: 93 }]) {
  const calls = [];
  return {
    calls,
    promise() {
      return { query: async (sql, params) => { calls.push({ sql, params }); return [rows, []]; } };
    }
  };
}

test('quality summary uses authoritative defect details and excludes split parents', async () => {
  const executor = fakeExecutor();
  const result = await executeProductionQualityQuery({
    queryId: 'quality.ok_ng.summary',
    filters: { from: '2026-12-01', to: '2026-12-07' },
    scope: { type: 'LIMITED', processIds: new Set([1, 3]) },
    executor
  });
  assert.equal(result.data[0].total_ng, 3);
  assert.match(executor.calls[0].sql, /production_report_defects/);
  assert.match(executor.calls[0].sql, /split_from_report_id/);
  assert.match(executor.calls[0].sql, /pr\.process_id IN \(\?,\?\)/);
  assert.deepEqual(executor.calls[0].params, ['2026-12-01', '2026-12-07', 1, 3]);
});

test('defect type query binds process scope and defect code', async () => {
  const executor = fakeExecutor([]);
  await executeProductionQualityQuery({
    queryId: 'quality.defects.by_type',
    filters: { from: '2026-12-01', to: '2026-12-02', defect_code: 'KQD' },
    scope: { type: 'LIMITED', processIds: new Set([2]) },
    executor
  });
  assert.match(executor.calls[0].sql, /dt\.status='active'/);
  assert.match(executor.calls[0].sql, /GROUP BY dt\.id/);
  assert.deepEqual(executor.calls[0].params, ['2026-12-01', '2026-12-02', 2, 'KQD', 'KQD']);
});

test('rejects unsupported quality query shapes', async () => {
  await assert.rejects(
    executeProductionQualityQuery({
      queryId: 'quality.defects.by_product',
      filters: {}, scope: { type: 'ALL' }, executor: fakeExecutor()
    }),
    { code: 'QUERY_NOT_IMPLEMENTED', status: 501 }
  );
});

test('requires authorized query context', async () => {
  await assert.rejects(
    executeProductionQualityQuery({ queryId: 'quality.ok_ng.summary', filters: {}, executor: fakeExecutor() }),
    { code: 'QUERY_CONTEXT_REQUIRED', status: 400 }
  );
});
