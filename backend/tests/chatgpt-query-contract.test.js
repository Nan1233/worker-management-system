'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateKtcQueryRequest } = require('../services/chatgptQueryContract');

test('accepts a bounded report summary request', () => {
  const result = validateKtcQueryRequest({ query_id:'reports.summary', filters:{from:'2026-12-01',to:'2026-12-07',process_id:1} });
  assert.equal(result.queryId, 'reports.summary');
  assert.equal(result.filters.process_id, 1);
});

test('rejects arbitrary SQL and unknown query identifiers', () => {
  assert.throws(() => validateKtcQueryRequest({query_id:'SELECT * FROM users',filters:{}}), {code:'QUERY_NOT_ALLOWED'});
  assert.throws(() => validateKtcQueryRequest({query_id:'reports.summary',sql:'SELECT 1',filters:{from:'2026-12-01',to:'2026-12-02'}}), {code:'INVALID_BODY'});
});

test('rejects unknown filters even when values look harmless', () => {
  assert.throws(() => validateKtcQueryRequest({query_id:'reports.summary',filters:{from:'2026-12-01',to:'2026-12-02',order_by:'id'}}), {code:'FILTER_NOT_ALLOWED'});
});

test('rejects impossible dates and ranges longer than 31 days', () => {
  assert.throws(() => validateKtcQueryRequest({query_id:'reports.summary',filters:{from:'2026-02-30',to:'2026-03-01'}}), {code:'INVALID_DATE'});
  assert.throws(() => validateKtcQueryRequest({query_id:'reports.summary',filters:{from:'2026-01-01',to:'2026-02-01'}}), {code:'DATE_RANGE_TOO_LARGE'});
});

test('rejects invalid pagination and process identifiers', () => {
  assert.throws(() => validateKtcQueryRequest({query_id:'reports.approved.list',filters:{from:'2026-12-01',to:'2026-12-02',page_size:101}}), {code:'INVALID_PAGE_SIZE'});
  assert.throws(() => validateKtcQueryRequest({query_id:'machines.by_process',filters:{process_id:0}}), {code:'INVALID_PROCESS_ID'});
});

test('requires all standard resolver inputs', () => {
  assert.throws(() => validateKtcQueryRequest({query_id:'standards.resolve',filters:{process_id:1,product_code:'5092'}}), {code:'STANDARD_LOOKUP_REQUIRED'});
});

test('requires two bounded periods for reconciliation', () => {
  assert.throws(() => validateKtcQueryRequest({query_id:'reconcile.period_totals',filters:{period_a_from:'2026-12-01',period_a_to:'2026-12-02'}}), {code:'DATE_RANGE_REQUIRED'});
});
