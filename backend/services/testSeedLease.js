'use strict';
const { randomUUID } = require('crypto');
const { assertTestSeedIdentity } = require('./testSeedGuard');
const KEY = 'ktc-test-v1';
// Requires separately provisioned TEST table with PRIMARY KEY(seed_key),
// owner_token VARCHAR(36), fence BIGINT UNSIGNED, expires_at DATETIME(6).
// A lease alone is not a write fence: every independent write transaction
// must validate and lock this row before mutation.
async function acquireTestSeedLease(connection, env = process.env) {
  await assertTestSeedIdentity(connection,env);
  const owner = randomUUID();
  await connection.query('INSERT INTO ktc_test_seed_leases (seed_key,owner_token,fence,expires_at) VALUES (?,?,1,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 120 SECOND)) ON DUPLICATE KEY UPDATE owner_token=IF(expires_at<=UTC_TIMESTAMP(6),VALUES(owner_token),owner_token),fence=IF(expires_at<=UTC_TIMESTAMP(6),fence+1,fence),expires_at=IF(expires_at<=UTC_TIMESTAMP(6),VALUES(expires_at),expires_at)',[KEY,owner]);
  const [rows] = await connection.query('SELECT owner_token,CAST(fence AS CHAR) AS fence FROM ktc_test_seed_leases WHERE seed_key=? AND expires_at>UTC_TIMESTAMP(6)',[KEY]);
  if (rows.length!==1 || rows[0].owner_token!==owner) return null;
  return Object.freeze({owner,fence:rows[0].fence});
}
async function assertTestSeedFence(connection, lease, env = process.env) {
  await assertTestSeedIdentity(connection,env);
  if (!lease || !/^[0-9]+$/.test(lease.fence)) throw new Error('TEST_SEED_LEASE_INVALID');
  const [rows] = await connection.query('SELECT seed_key FROM ktc_test_seed_leases WHERE seed_key=? AND owner_token=? AND fence=? AND expires_at>UTC_TIMESTAMP(6) FOR UPDATE',[KEY,lease.owner,lease.fence]);
  if (rows.length!==1) throw new Error('TEST_SEED_LEASE_LOST');
  // Force a write conflict with lease takeover even in optimistic transactions.
  const [result] = await connection.query('UPDATE ktc_test_seed_leases SET write_seq=write_seq+1 WHERE seed_key=? AND owner_token=? AND fence=? AND expires_at>UTC_TIMESTAMP(6)',[KEY,lease.owner,lease.fence]);
  if (Number(result?.affectedRows)!==1) throw new Error('TEST_SEED_LEASE_LOST');
}
async function releaseTestSeedLease(connection, lease, env = process.env) {
  await assertTestSeedIdentity(connection,env);
  await connection.query('UPDATE ktc_test_seed_leases SET expires_at=UTC_TIMESTAMP(6) WHERE seed_key=? AND owner_token=? AND fence=?',[KEY,lease.owner,lease.fence]);
}
module.exports = {acquireTestSeedLease,assertTestSeedFence,releaseTestSeedLease};
