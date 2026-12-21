'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {reconcileApprovedNotifications}=require('../services/testSeedProductionRunner');
test('resume skips existing approval notification and rejects duplicates',async()=>{
 let count=1, commits=0, rollbacks=0; const queries=[];
 const connection={beginTransaction:async()=>{},commit:async()=>{commits++;},rollback:async()=>{rollbacks++;},promise:()=>({query:async(sql,params)=>{
 queries.push({sql,params});
 if(sql.includes('production_reports'))return [[{id:42}]];
 if(sql.includes('notifications'))return [Array.from({length:count},(_,i)=>({id:i+1}))];
 throw Error('unexpected SQL');
 }})};
 const executor={withConnection:work=>work(connection)};
 const rows=[{id:12,status:'approved',work_date:'2026-12-18'}];
 await reconcileApprovedNotifications(executor,rows,7);
 assert.equal(commits,1);
 assert.deepEqual(queries[0].params,[12]);
 assert.deepEqual(queries[1].params,[7,42]);
 assert.match(queries[1].sql,/FOR UPDATE/);
 count=2;
 await assert.rejects(reconcileApprovedNotifications(executor,rows,7),/NOTIFICATION_DUPLICATE/);
 assert.equal(rollbacks,1); assert.equal(commits,1);
});
