'use strict';
async function runScheduledTestSeed(env, poolFactory, initialize) {
  if (env?.KTC_ENVIRONMENT !== 'test' || env.KTC_TEST_SEED_ENABLED !== 'true') return {status:'disabled'};
  if (env.DB_NAME !== 'worker_management_test' || env.KTC_TEST_SEED_DATABASE !== env.DB_NAME) throw new Error('TEST_SEED_SCHEDULE_IDENTITY');
  return initialize(poolFactory(),env);
}
module.exports = {runScheduledTestSeed};
