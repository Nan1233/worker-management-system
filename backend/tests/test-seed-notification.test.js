'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
// Close the imported DB pool after mocked tests; no real connection is needed.
test.after(async()=>{await require('../config/db').closePool();});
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

test('missing notification is inserted on same transaction, resume skips it, failure rolls back',async(t)=>{
 const old=process.env.KTC_RUNTIME_SCHEMA_REPAIR;
 process.env.KTC_RUNTIME_SCHEMA_REPAIR='0';
 t.after(()=>{if(old===undefined)delete process.env.KTC_RUNTIME_SCHEMA_REPAIR;else process.env.KTC_RUNTIME_SCHEMA_REPAIR=old;});
 let persisted=false, staged=false, fail=false;
 const events=[], inserts=[];
 const connection={
  beginTransaction:async()=>{events.push('begin');staged=false;},
  commit:async()=>{events.push('commit');persisted=persisted||staged;},
  rollback:async()=>{events.push('rollback');staged=false;},
  promise:()=>({query:async(sql,params)=>{
   if(sql.includes('FROM production_reports'))return [[{id:42,shift:'A',product_name:'TEST'}],[]];
   if(sql.includes('FROM notifications'))return [persisted?[{id:1}]:[],[]];
   if(sql.includes('INSERT INTO notifications')){
    events.push('insert');inserts.push(params);
    if(fail)throw Error('insert failed');
    staged=true;return [{affectedRows:1},[]];
   }
   throw Error('unexpected SQL: '+sql);
  }})
 };
 const executor={withConnection:work=>work(connection)};
 const rows=[{id:12,status:'approved',work_date:'2026-12-18'}];
 await reconcileApprovedNotifications(executor,rows,7);
 assert.deepEqual(events,['begin','insert','commit']);
 assert.deepEqual(inserts[0],[7,'report_approved','Báo cáo đã được duyệt','Báo cáo ngày 2026-12-18, ca A, sản phẩm TEST đã được duyệt.','/worker/history/42?source=approved','approved_report',42]);
 await reconcileApprovedNotifications(executor,rows,7);
 assert.equal(inserts.length,1);
 assert.deepEqual(events.slice(-2),['begin','commit']);
 persisted=false;fail=true;
 await assert.rejects(reconcileApprovedNotifications(executor,rows,7),/insert failed/);
 assert.deepEqual(events.slice(-3),['begin','insert','rollback']);
 assert.equal(persisted,false);
});
