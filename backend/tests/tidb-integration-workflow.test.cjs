'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('TiDB integration workflow is dispatch-only, branch-scoped, approval-gated, and non-deploying', () => {
  const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/tidb-concurrency-integration.yml'), 'utf8');
  assert.match(workflow, /^on:\n  workflow_dispatch:\s*$/m);
  assert.doesNotMatch(workflow, /^\s+(push|pull_request|schedule):/m);
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/codex\/tidb-disposable-guard-20261209'/);
  assert.match(workflow, /environment:\n\s+name: tidb-disposable/);
  assert.match(workflow, /KTC_IT_DB_TLS: 'true'/);
  assert.match(workflow, /node --test tests\/tidb-integration-safety\.test\.cjs/);
  assert.match(workflow, /Require DBA-provisioned disposable target/);\n  assert.match(workflow, /validateConfig\\(process\\.env\\)/);\n  assert.match(workflow, /npm run test:integration/);
  assert.doesNotMatch(workflow, /\b(deploy|wrangler deploy|cloudflare deploy)\b/i);
});
