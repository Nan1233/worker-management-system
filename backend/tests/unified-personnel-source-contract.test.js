const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../controllers/userUpdateController'), 'utf8');
test('all authorized personnel updates use a transaction', () => {
  assert.match(source, /await connection\.beginTransaction\(\); updateTransaction = true/);
  assert.doesNotMatch(source, /if\(req\.user\?\.role === 'lead'\)\s*\{\s*await connection\.beginTransaction/);
  assert.match(source, /if\(updateTransaction\).*connection\.rollback/);
});
test('shared assignments survive scoped replacement', () => {
  assert.match(source, /effectiveProcessIds = normalizeProcessIds\(\[\.\.\.processIds, \.\.\.outside\]\)/);
  assert.match(source, /replaceProcessAssignments\(connection,found\[0\]\.role,id,found\[0\]\.worker_id,effectiveProcessIds\)/);
});
test('session revocation precedes commit and cache invalidation', () => {
  const revoke = source.indexOf('await revokeAllUserFamilies(id');
  const commit = source.indexOf('await connection.commit()', revoke);
  const cache = source.indexOf('clearWorkerProfile(id)', commit);
  assert.ok(revoke >= 0 && commit > revoke && cache > commit);
});
