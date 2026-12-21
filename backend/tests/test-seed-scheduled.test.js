'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {runScheduledTestSeed} = require('../services/testSeedScheduled');
const env={KTC_ENVIRONMENT:'test',KTC_TEST_SEED_ENABLED:'true',DB_NAME:'worker_management_test',KTC_TEST_SEED_DATABASE:'worker_management_test'};
test('MAIN and disabled never acquire pool',async()=>{
  for(const e of [{...env,KTC_ENVIRONMENT:'main'},{...env,KTC_TEST_SEED_ENABLED:'false'},{}])
    assert.deepEqual(await runScheduledTestSeed(e,()=>assert.fail(),()=>assert.fail()),{status:'disabled'});
});
test('wrong database fails before pool acquisition',async()=>{
  await assert.rejects(runScheduledTestSeed({...env,DB_NAME:'worker_management'},()=>assert.fail(),()=>assert.fail()),/IDENTITY/);
});
test('one coordinator call per scheduled event preserves blocked result',async()=>{
  let calls=0; const pool={};
  const result=await runScheduledTestSeed(env,()=>pool,async(p,e)=>{calls++;assert.equal(p,pool);assert.equal(e,env);return {status:'blocked'};});
  assert.equal(calls,1);assert.deepEqual(result,{status:'blocked'});
});
