'use strict';
const { assertTestSeedIdentity } = require('./testSeedGuard');

// Deliberately locked until B05 source acceptance is complete.
// No environment variable may bypass this source gate.
const SOURCE_ACCEPTED = false;
async function initializeTestSeed(pool, env = process.env) {
  if (env.KTC_ENVIRONMENT !== 'test' || env.KTC_TEST_SEED_ENABLED !== 'true') return {status:'disabled'};
  if (!SOURCE_ACCEPTED) return {status:'blocked',reason:'B05_SOURCE_ACCEPTANCE_REQUIRED'};
  if (env.KTC_RUNTIME_SCHEMA_REPAIR === '1' || process.env.KTC_RUNTIME_SCHEMA_REPAIR === '1') throw new Error('TEST_SEED_RUNTIME_SCHEMA_REPAIR_FORBIDDEN');
  const connection = await pool.getConnection();
  try {
    await assertTestSeedIdentity(connection,env);
    // Ledger must be provisioned separately in TEST. Startup must never run DDL.
    await connection.query('SELECT seed_key FROM ktc_test_seed_runs LIMIT 1');
  } finally {
    await connection.release();
  }
  // Master and report batching require a durable, bounded scheduler.
  // Fail closed rather than start an unbounded Worker invocation.
  throw new Error('TEST_SEED_BATCH_SCHEDULER_REQUIRED');
}
module.exports = { initializeTestSeed };
