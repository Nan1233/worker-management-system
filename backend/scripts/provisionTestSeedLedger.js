'use strict';
const { assertTestSeedIdentity } = require('../services/testSeedGuard');

async function provisionTestSeedLedger(pool, env = process.env) {
  const connection = await pool.getConnection();
  try {
    await assertTestSeedIdentity(connection, env);
    await connection.query(
      'CREATE TABLE IF NOT EXISTS ktc_test_seed_runs (seed_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY, completed_at DATETIME NULL) ENGINE=InnoDB'
    );
    await assertTestSeedIdentity(connection, env);
    await connection.query(
      'CREATE TABLE IF NOT EXISTS ktc_test_seed_leases (seed_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY, owner_token VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, fence BIGINT UNSIGNED NOT NULL, write_seq BIGINT UNSIGNED NOT NULL DEFAULT 0, expires_at DATETIME(6) NOT NULL) ENGINE=InnoDB'
    );
  } finally {
    await connection.release();
  }
}
module.exports = { provisionTestSeedLedger };
