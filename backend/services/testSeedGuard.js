'use strict';
// Fail closed before any seed query or mutation, including direct service callers.
async function assertTestSeedIdentity(connection, env = process.env) {
  if (env.KTC_ENVIRONMENT !== 'test' || env.KTC_TEST_SEED_ENABLED !== 'true') {
    throw new Error('TEST_SEED_DISABLED');
  }
  const expected = 'worker_management_test';
  if (env.KTC_TEST_SEED_DATABASE !== expected || env.DB_NAME !== expected) {
    throw new Error('TEST_SEED_DATABASE_NOT_ALLOWED');
  }
  const [rows] = await connection.query('SELECT DATABASE() AS db_name');
  if (rows?.length !== 1 || rows[0].db_name !== expected) {
    throw new Error('TEST_SEED_DATABASE_MISMATCH');
  }
  return expected;
}
module.exports = { assertTestSeedIdentity };
