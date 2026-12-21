'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createTestSeedWriteExecutor}=require('../services/testSeedWriteExecutor');
function fixture({failRollback=false}={}){
 const calls=[];
 const env={KTC_ENVIRONMENT:'test',KTC_TEST_SEED_ENABLED:'true',DB_NAME:'worker_management_test',KTC_TEST_SEED_DATABASE:'worker_management_test'};
 const conn={
 query(sql,params,cb){if(sql.includes('DATABASE()'))return cb(null,[{db_name:env.DB_NAME}]);if(sql.includes('FOR UPDATE'))return cb(null,[{seed_key:'ktc-test-v1'}]);if(sql.includes('write_seq'))return cb(null,{affectedRows:1});cb(null,[]);},
 beginTransaction(cb){calls.push('begin');queueMicrotask(()=>cb(null));},
 commit(cb){calls.push('commit');cb(null);},
 rollback(cb){calls.push('rollback');cb(failRollback?new Error('rollback failed'):null);},
 release(){calls.push('release');}
 };
 const db={getConnection(cb){cb(null,conn);}};
 return {calls,executor:createTestSeedWriteExecutor(db,env,{owner:'owner',fence:'1'})};
}
test('release waits for queued begin and commit and is idempotent',async()=>{
 const {calls,executor}=fixture();const c=await executor.acquireConnection();
 const begin=c.beginTransaction();const commit=c.commit();const release=c.release();
 assert.equal(c.release(),release);
 await Promise.all([begin,commit,release]);
 assert.deepEqual(calls,['begin','commit','release']);
 await assert.rejects(c.beginTransaction(),/RELEASED/);
});
test('failed rollback without destroy never returns connection to pool',async()=>{
 const {calls,executor}=fixture({failRollback:true});const c=await executor.acquireConnection();
 await c.beginTransaction();
 await assert.rejects(c.release(),/QUARANTINED_NO_DESTROY/);
 assert.deepEqual(calls,['begin','rollback']);
});

test('explicit failed rollback quarantines connection without retry',async()=>{
 const {calls,executor}=fixture({failRollback:true});const c=await executor.acquireConnection();
 await c.beginTransaction();await assert.rejects(c.rollback(),/rollback failed/);
 await assert.rejects(c.release(),/QUARANTINED_NO_DESTROY/);
 assert.deepEqual(calls,['begin','rollback']);
});
