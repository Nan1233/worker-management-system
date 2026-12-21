'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {initializeTestSeed,runProductionBatch}=require('../services/testSeedStartup');
const {runScheduledTestSeed}=require('../services/testSeedScheduled');
const env={KTC_ENVIRONMENT:'test',KTC_TEST_SEED_ENABLED:'true',DB_NAME:'worker_management_test',KTC_TEST_SEED_DATABASE:'worker_management_test'};
test('startup, scheduled and batch entrypoints preserve locked source gate without DB access',async()=>{
 const pool={getConnection:async()=>assert.fail('database access while source gate locked')};
 const blocked={status:'blocked',reason:'B05_SOURCE_ACCEPTANCE_REQUIRED'};
 assert.deepEqual(await initializeTestSeed(pool,env),blocked);
 assert.deepEqual(await runScheduledTestSeed(env,()=>pool,initializeTestSeed),blocked);
 assert.deepEqual(await runProductionBatch(pool,[],env),blocked);
 assert.deepEqual(await initializeTestSeed(pool,{...env,KTC_ENVIRONMENT:'main'}),{status:'disabled'});
});
