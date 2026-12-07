'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { executeProductionAggregateQuery } = require('../services/chatgptProductionAggregateQueries');

function fakeExecutor(rows = [{report_count:2,total_ok:90,total_ng:3,total_output:93}]) {
  const calls = [];
  return {
    calls,
    promise() { return { query: async (sql, params) => { calls.push({sql,params}); return [rows, []]; } }; }
  };
}

test('summary uses approved reports, excludes split parents, binds dates and applies process scope', async () => {
  const executor = fakeExecutor();
  const result = await executeProductionAggregateQuery({
    queryId:'reports.summary',
    filters:{from:'2026-12-01',to:'2026-12-07'},
    scope:{type:'LIMITED',processIds:new Set([1,3])},
    executor
  });
  assert.equal(result.data[0].total_output,93);
  assert.match(executor.calls[0].sql,/status.*approved/i);
  assert.match(executor.calls[0].sql,/split_from_report_id/);
  assert.match(executor.calls[0].sql,/pr\.process_id IN \(\?,\?\)/);
  assert.deepEqual(executor.calls[0].params,['2026-12-01','2026-12-07',1,3]);
});

test('caller process filter only narrows the scoped query', async () => {
  const executor = fakeExecutor();
  await executeProductionAggregateQuery({
    queryId:'reports.by_day',
    filters:{from:'2026-12-01',to:'2026-12-02',process_id:3},
    scope:{type:'LIMITED',processIds:new Set([1,3])},
    executor
  });
  assert.deepEqual(executor.calls[0].params,['2026-12-01','2026-12-02',3,1,3]);
  assert.match(executor.calls[0].sql,/pr\.process_id=\?/);
  assert.match(executor.calls[0].sql,/pr\.process_id IN \(\?,\?\)/);
});

test('rejects query IDs without a fixed aggregate template', async () => {
  await assert.rejects(
    executeProductionAggregateQuery({queryId:'reports.machine_hours',filters:{},scope:{type:'ALL'},executor:fakeExecutor()}),
    {code:'QUERY_NOT_IMPLEMENTED',status:501}
  );
});

test('top products limit is parameterized and bounded by contract upstream', async () => {
  const executor = fakeExecutor([]);
  await executeProductionAggregateQuery({
    queryId:'reports.top_products',
    filters:{from:'2026-12-01',to:'2026-12-02',limit:5},
    scope:{type:'ALL'},
    executor
  });
  assert.match(executor.calls[0].sql,/LIMIT \?/);
  assert.equal(executor.calls[0].params.at(-1),5);
});
