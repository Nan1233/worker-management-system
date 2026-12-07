'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { executeProductionReportListQuery } = require('../services/chatgptProductionReportListQueries');

function fakeModel(result) {
  const calls = [];
  return {
    calls,
    async getApproved(...args) { calls.push(['getApproved', ...args]); return result; },
    async getPending(...args) { calls.push(['getPending', ...args]); return result; }
  };
}

test('approved list reuses existing model, maps date filters and disables metadata', async () => {
  const model = fakeModel({
    items: [{ id: 7, worker_code: '599', full_name: 'A', status: 'approved', extra_data: { secret: true }, machine_lines: [{ machine_code: 'LT-1', internal_secret: true }] }],
    pagination: { page: 1, page_size: 20, total: 1 }
  });
  const result = await executeProductionReportListQuery({
    queryId: 'reports.approved.list',
    actor: { id: 10, role: 'manager' },
    filters: { from: '2026-12-01', to: '2026-12-07', worker_code: '599' },
    dependencies: { model }
  });
  assert.equal(model.calls[0][0], 'getApproved');
  assert.equal(model.calls[0][1], 10);
  assert.equal(model.calls[0][2].date_from, '2026-12-01');
  assert.equal(model.calls[0][2].date_to, '2026-12-07');
  assert.equal(model.calls[0][2].search, '599');
  assert.equal(model.calls[0][2].include_meta, false);
  assert.equal(model.calls[0][3], false);
  assert.equal(result.data[0].extra_data, undefined);
  assert.equal(result.data[0].machine_lines[0].internal_secret, undefined);
  assert.equal(result.pagination.total, 1);
});

test('pending list uses manager identity and does not elevate admin_ops to global scope', async () => {
  const model = fakeModel({ items: [], pagination: { page: 2, page_size: 5, total: 0 } });
  await executeProductionReportListQuery({
    queryId: 'reports.pending.list',
    actor: { id: 21, role: 'admin_ops' },
    filters: { page: 2, page_size: 5, process_id: 3 },
    dependencies: { model }
  });
  assert.equal(model.calls[0][0], 'getPending');
  assert.equal(model.calls[0][1], 21);
  assert.equal(model.calls[0][2].process_id, 3);
  assert.equal(model.calls[0][3], false);
});

test('rejects unsupported query and missing authenticated actor', async () => {
  await assert.rejects(
    executeProductionReportListQuery({ queryId: 'reports.machine_hours', actor: { id: 1, role: 'admin' } }),
    { code: 'QUERY_NOT_IMPLEMENTED', status: 501 }
  );
  await assert.rejects(
    executeProductionReportListQuery({ queryId: 'reports.pending.list', actor: { role: 'manager' }, dependencies: { model: fakeModel({ items: [] }) } }),
    { code: 'ACTOR_REQUIRED', status: 401 }
  );
});
