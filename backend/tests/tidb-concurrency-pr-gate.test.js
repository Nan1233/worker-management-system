'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WORKFLOW = fs.readFileSync(
  path.resolve(__dirname, '../../.github/workflows/tidb-concurrency-pr-gate.yml'),
  'utf8'
);

const EXPECTED = Object.freeze({
  repository: 'Nan1233/worker-management-system',
  pr: 394,
  base: 'test',
  head: 'codex/tidb-disposable-review-fix-20261209',
  sha: 'ead3d6a7af12a3e737b3fa0fe618979e8ee896d5',
  label: 'run-tidb-disposable-integration'
});

function eventPayload({
  action = 'labeled',
  draft = false,
  labels = [EXPECTED.label],
  number = EXPECTED.pr,
  repository = EXPECTED.repository,
  base = EXPECTED.base,
  head = EXPECTED.head,
  headRepository = EXPECTED.repository,
  sha = EXPECTED.sha
} = {}) {
  return {
    action,
    repository: { full_name: repository },
    pull_request: {
      number,
      draft,
      labels: labels.map((name) => ({ name })),
      base: { ref: base },
      head: { ref: head, sha, repo: { full_name: headRepository } }
    }
  };
}

// Mirrors the complete fail-closed job predicate for GitHub pull_request payloads.
function shouldRun(event) {
  const pr = event.pull_request;
  return pr.number === EXPECTED.pr
    && pr.base.ref === EXPECTED.base
    && pr.head.ref === EXPECTED.head
    && pr.head.repo.full_name === event.repository.full_name
    && event.repository.full_name === EXPECTED.repository
    && pr.head.sha === EXPECTED.sha
    && pr.labels.some((label) => label.name === EXPECTED.label)
    && pr.draft === false;
}

test('workflow subscribes to both label and ready-for-review transitions', () => {
  assert.match(WORKFLOW, /pull_request:\\s*\\n\\s+branches: \\[test\\]\\s*\\n\\s+types: \\[labeled, ready_for_review\\]/);
  assert.match(WORKFLOW, /contains\\(github\\.event\\.pull_request\\.labels\\.\\*\\.name, 'run-tidb-disposable-integration'\\)/);
  assert.match(WORKFLOW, /github\\.event\\.pull_request\\.draft == false/);
  assert.doesNotMatch(WORKFLOW, /github\\.event\\.label\\.name/);
  assert.match(WORKFLOW, /github\\.event\\.pull_request\\.head\\.sha == 'ead3d6a7af12a3e737b3fa0fe618979e8ee896d5'/);
  assert.match(WORKFLOW, /ref: ead3d6a7af12a3e737b3fa0fe618979e8ee896d5/);
  assert.match(WORKFLOW, /environment:\\s*\\n\\s+name: tidb-disposable/);
  assert.match(WORKFLOW, /permissions:\\s*\\n\\s+contents: read/);
});

test('label first while Draft, then Ready: ready_for_review sees the existing label', () => {
  const labeledWhileDraft = eventPayload({ action: 'labeled', draft: true });
  assert.equal(shouldRun(labeledWhileDraft), false);
  const markedReady = eventPayload({ action: 'ready_for_review', draft: false });
  assert.equal(shouldRun(markedReady), true);
});

test('Ready first without label is skipped; adding label afterward triggers the job', () => {
  const readyWithoutLabel = eventPayload({ action: 'ready_for_review', labels: [] });
  assert.equal(shouldRun(readyWithoutLabel), false);
  const labeledAfterReady = eventPayload({ action: 'labeled' });
  assert.equal(shouldRun(labeledAfterReady), true);
});

test('missing label always skips the job', () => {
  assert.equal(shouldRun(eventPayload({ labels: [] })), false);
});

test('wrong PR, repository, base, head branch, head repository or SHA always skips', () => {
  const invalidCases = [
    { number: 395 },
    { repository: 'another-owner/worker-management-system' },
    { base: 'main' },
    { head: 'unexpected-branch' },
    { headRepository: 'fork/worker-management-system' },
    { sha: '0000000000000000000000000000000000000000' }
  ];
  for (const invalid of invalidCases) {
    assert.equal(shouldRun(eventPayload(invalid)), false, JSON.stringify(invalid));
  }
});
