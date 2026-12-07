'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { getQueryAuthorization } = require('../services/chatgptQueryAuthorization');

test('maps each approved query family to an existing KTC permission', () => {
  assert.equal(getQueryAuthorization('reports.approved.list',{role:'manager'}).permission,'REPORT_APPROVED_VIEW');
  assert.equal(getQueryAuthorization('reports.pending.list',{role:'lead'}).permission,'REPORT_PENDING_VIEW');
  assert.equal(getQueryAuthorization('workers.directory',{role:'admin_ops'}).permission,'USER_VIEW');
  assert.equal(getQueryAuthorization('standards.resolve',{role:'manager'}).permission,'MASTER_VIEW');
});

test('does not authorize workers or unknown roles for broad ChatGPT queries', () => {
  assert.equal(getQueryAuthorization('reports.summary',{role:'worker'}).reason,'ROLE_NOT_ALLOWED');
  assert.equal(getQueryAuthorization('reports.summary',{role:'guest'}).allowed,false);
});

test('keeps worker-level reconciliation out of v1', () => {
  assert.equal(getQueryAuthorization('reconcile.worker_totals',{role:'admin'}).reason,'QUERY_NOT_IN_V1');
});

test('does not treat a query permission mapping as proof of permission grant', () => {
  const policy = getQueryAuthorization('reports.approved.list',{role:'manager'});
  assert.equal(policy.allowed,true);
  assert.equal(policy.permission,'REPORT_APPROVED_VIEW');
  // Route must still call permissionMiddleware(policy.permission) or hasPermission(actor,...).
});
