'use strict';
async function assertTestSeedIdentity(connection, env = process.env) {
  if (env.KTC_ENVIRONMENT !== 'test' || env.KTC_TEST_SEED_ENABLED !== 'true') throw new Error('TEST_SEED_DISABLED');
  const expected = String(env.KTC_TEST_SEED_DATABASE || '').trim();
  if (!/^worker[-_]management[-_]test$/.test(expected)) throw new Error('TEST_SEED_DATABASE_NOT_ALLOWED');
  const [rows] = await connection.query('SELECT DATABASE() AS db_name');
  if (rows?.length !== 1 || rows[0].db_name !== expected) throw new Error('TEST_SEED_DATABASE_MISMATCH');
  return expected;
}
module.exports = { assertTestSeedIdentity };
