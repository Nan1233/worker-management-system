'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
// Close the imported DB pool after mocked tests; no real connection is needed.
test.after(async()=>{await require('../config/db').closePool();});
const {createSubmissionAuditWriter}=require('../services/productionTempSubmissionAuditService');
test('seed audit recovery rejects mismatched report before any write',async()=>{
 const writes=[]; let rolledBack=0, released=0;
 const connection={beginTransaction:cb=>cb(null),release:async()=>{released++;},query(sql,params,cb){
 if(/^SELECT/.test(sql))return cb(null,[{id:12,status:'pending',worker_id:99,process_id:9,work_date:'2026-12-18'}]);
 writes.push(sql);cb(null,{affectedRows:1});
 }};
 const writer=createSubmissionAuditWriter(async()=>{rolledBack++;}, {acquireConnection:async()=>connection});
 await assert.rejects(writer({tempIds:[12],audit:{userId:7},seedRecovery:{worker_id:8,process_id:9,work_date:'2026-12-18',client_request_id:'ktc-test-v1-9701-2026-12-18'}}),/TEST_SEED_AUDIT_IDENTITY/);
 assert.deepEqual(writes,[]);
 assert.equal(rolledBack,1); assert.equal(released,1);
});
