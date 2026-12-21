'use strict';
const { assertTestSeedIdentity } = require('./testSeedGuard');
const { assertTestSeedFence } = require('./testSeedLease');

// Requires a pre-provisioned transactional ktc_test_seed_runs table:
// seed_key VARCHAR(128) PRIMARY KEY, completed_at DATETIME NULL.
// Provision separately in TEST deployment, never through this module.
// All seed writes must use the supplied connection; no DDL or nested commits.
async function runTestSeedTransaction(pool, seedKey, seed, env = process.env, lease = null) {
  if (typeof seedKey !== 'string' || !/^[a-zA-Z0-9:_-]{1,128}$/.test(seedKey) || typeof seed !== 'function') {
    throw new Error('TEST_SEED_INVALID_ARGUMENT');
  }
  if (!lease) throw new Error('TEST_SEED_LEASE_REQUIRED');
  const connection = await pool.getConnection();
  let started = false;
  try {
    await assertTestSeedIdentity(connection, env);
    await connection.beginTransaction();
    started = true;
    await assertTestSeedFence(connection, lease, env);
    // Unique primary key serializes competing writers. A TiDB optimistic
    // write conflict must abort the entire transaction, not retry the callback.
    await connection.query(
      'INSERT INTO ktc_test_seed_runs (seed_key, completed_at) VALUES (?, NULL) ON DUPLICATE KEY UPDATE seed_key = seed_key',
      [seedKey]
    );
    const [rows] = await connection.query(
      'SELECT completed_at FROM ktc_test_seed_runs WHERE seed_key = ? FOR UPDATE',
      [seedKey]
    );
    if (rows.length !== 1) throw new Error('TEST_SEED_LEDGER_INVALID');
    if (rows[0].completed_at != null) {
      await connection.commit();
      started = false;
      return { status: 'already_completed' };
    }
    await seed(connection);
    await connection.query(
      'UPDATE ktc_test_seed_runs SET completed_at = CURRENT_TIMESTAMP WHERE seed_key = ?',
      [seedKey]
    );
    await connection.commit();
    started = false;
    return { status: 'completed' };
  } catch (error) {
    if (started) {
      try { await connection.rollback(); }
      catch (rollbackError) {
        throw new AggregateError([error, rollbackError], 'TEST_SEED_ROLLBACK_FAILED');
      }
    }
    throw error;
  } finally {
    await connection.release();
  }
}
module.exports = { runTestSeedTransaction };
