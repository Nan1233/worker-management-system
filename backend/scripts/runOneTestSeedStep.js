'use strict';
// One bounded seed checkpoint per manual invocation. Never imported by the API.
const { assertTestSeedIdentity } = require('../services/testSeedGuard');

async function runOneTestSeedStep(pool, env = process.env, initialize = null) {
  if (env.KTC_ENVIRONMENT !== 'test' ||
      env.KTC_TEST_SEED_ENABLED !== 'true' ||
      env.KTC_TEST_SEED_DATABASE !== 'worker_management_test' ||
      env.DB_NAME !== 'worker_management_test' ||
      (env.KTC_CLOUDFLARE_WORKER === 'true' || globalThis.__KTC_CLOUDFLARE_WORKER)) {
    throw new Error('TEST_SEED_RUNNER_GUARD');
  }
  const connection = await pool.getConnection();
  try { await assertTestSeedIdentity(connection, env); }
  finally { await connection.release(); }
  const execute = initialize || require('../services/testSeedStartup').initializeTestSeed;
  const result = await execute(pool, env);
  if (!result || !['partial', 'completed', 'busy'].includes(result.status)) {
    throw new Error('TEST_SEED_RUNNER_UNEXPECTED_STATUS');
  }
  return result;
}

if (require.main === module) {
  const db = require('../config/db');
  runOneTestSeedStep(db.promise()).then(result => {
    console.log(JSON.stringify({ type: 'test_seed_manual_step', status: result.status,
      stage: result.stage || null, slice: result.slice || null,
      remainingInSlice: result.remainingInSlice ?? null }));
  }).catch(error => {
    console.error(JSON.stringify({ type: 'test_seed_manual_failure',
      code: /^TEST_SEED_[A-Z0-9_]+$/.test(error.message || '') ? error.message : (error.code && /^[A-Z][A-Z0-9_]{2,80}$/.test(error.code) ? error.code : 'TEST_SEED_STEP_FAILED'),
      errno: Number.isInteger(error.errno) ? error.errno : null,
      sqlState: /^[A-Z0-9]{5}$/.test(error.sqlState || '') ? error.sqlState : null,
      causeCode: error.cause && /^[A-Z][A-Z0-9_]{2,80}$/.test(error.cause.code || '') ? error.cause.code : null,
      missingColumn: error.code === 'ER_BAD_FIELD_ERROR' ? (/Unknown column '([A-Za-z_][A-Za-z0-9_.]{0,100})'/.exec(error.sqlMessage || error.message || '') || [])[1] || null : null }));
    process.exitCode = 1;
  }).finally(() => db.closePool());
}

module.exports = { runOneTestSeedStep };
