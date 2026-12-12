'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApprovedEditGuard } = require('../services/approvedEditConcurrency');
const { withApprovedReportTransaction } = require('../services/approvedReportTransaction');

test('approved edit never retries a lock-coded unknown COMMIT outcome', async () => {
  let attempts = 0;
  const error = Object.assign(new Error('lost commit response'), { errno: 1213, commitOutcomeUnknown: true });
  const run = createApprovedEditGuard()(async () => { attempts++; throw error; }, 'edit');
  await assert.rejects(run({reportId: 1}), e => e === error);
  assert.equal(attempts, 1);
});

test('approved edit never retries after failed rollback', async () => {
  let attempts = 0;
  const error = Object.assign(new Error('rollback failed'), { errno: 1205, rollbackFailed: true });
  const run = createApprovedEditGuard()(async () => { attempts++; throw error; }, 'edit');
  await assert.rejects(run({reportId: 1}), e => e === error);
  assert.equal(attempts, 1);
});

test('approved transaction waits for async release before returning', async () => {
  let released = false;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    release: async () => { await Promise.resolve(); released = true; }
  };
  const db = {promise: () => ({getConnection: async () => connection})};
  assert.equal(await withApprovedReportTransaction(db, 1, async () => 42), 42);
  assert.equal(released, true);
});

test('unknown approved COMMIT waits for connection discard and does not return success', async () => {
  let discarded = false;
  let released = false;
  const error = Object.assign(new Error('lost response'), {errno: 1213});
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { throw error; },
    rollback: async () => {},
    destroy: async () => { await Promise.resolve(); discarded = true; },
    release: async () => { released = true; }
  };
  const db = {promise: () => ({getConnection: async () => connection})};
  await assert.rejects(withApprovedReportTransaction(db, 1, async () => 42), e => e === error && e.commitOutcomeUnknown === true);
  assert.equal(discarded, true);
  assert.equal(released, false);
});


test('approved transaction preserves commit result if release and destroy fail',async()=>{
 for(const destroyFails of [false,true]){
  let attempts=0;
  const connection={beginTransaction:async()=>{},commit:async()=>{},release:async()=>{throw Error('release failed')},destroy:async()=>{attempts++;if(destroyFails)throw Error('destroy failed')}};
  const db={promise:()=>({getConnection:async()=>connection})};
  assert.equal(await withApprovedReportTransaction(db,1,async()=>42),42);
  assert.equal(attempts,1);
 }
});
test('pending edit cannot replace original request fingerprint or inject one into legacy rows',()=>{
 const {KEY,preserveFingerprint}=require('../services/submissionRequestFingerprint');
 assert.deepEqual(preserveFingerprint({[KEY]:'original',old:1},{[KEY]:'forged',note:'edit'}),{[KEY]:'original',note:'edit'});
 assert.deepEqual(preserveFingerprint('{}',{[KEY]:'forged',note:'edit'}),{note:'edit'});
});
