'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('TiDB integration workflow is dispatch-only, candidate-scoped, Environment-referenced, and non-deploying', () => {
  const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/tidb-concurrency-integration.yml'), 'utf8');
  assert.ok(workflow.includes('on:' + String.fromCharCode(10) + '  workflow_dispatch:'));
  assert.doesNotMatch(workflow, /^\s+(push|pull_request|schedule):/m);
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/codex\/tidb-disposable-review-fix-20261209'/);
  assert.ok(workflow.includes('environment:' + String.fromCharCode(10) + '      name: tidb-disposable'));
  assert.match(workflow, /KTC_IT_DB_TLS: 'true'/);
  assert.match(workflow, /KTC_IT_EXPECTED_CLUSTER_ID/);
  assert.match(workflow, /node --test tests\/tidb-integration-safety\.test\.cjs tests\/tidb-integration-sql-runner\.test\.js/);
  assert.match(workflow, /Require DBA-provisioned disposable target/);
  assert.match(workflow, /validateConfig\(process\.env\)/);
  assert.match(workflow, /npm run test:integration/);
  assert.doesNotMatch(workflow, /\b(deploy|wrangler deploy|cloudflare deploy)\b/i);
});

test('workflow documents that repository Environment approval is an external administrator prerequisite', () => {
  const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/tidb-concurrency-integration.yml'), 'utf8');
  assert.match(workflow, /Configure required reviewers on the GitHub Environment/);
  assert.match(workflow, /approval.*repository settings/i);
});
