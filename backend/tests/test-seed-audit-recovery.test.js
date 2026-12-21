'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createSubmissionAuditWriter}=require('../services/productionTempSubmissionAuditService');
test('seed audit recovery rejects mismatched report before any write',async()=>{
 const writes=[];
 const connection={beginTransaction:cb=>cb(null),release:async()=>{},query(sql,params,cb){
 if(/^SELECT/.test(sql))return cb(null,[{id:12,status:'pending',worker_id:99,process_id:9,work_date:'2026-12-18'}]);
 writes.push(sql);cb(null,{affectedRows:1});
 }};
 const writer=createSubmissionAuditWriter(async()=>{}, {acquireConnection:async()=>connection});
 await assert.rejects(writer({tempIds:[12],audit:{userId:7},seedRecovery:{worker_id:8,process_id:9,work_date:'2026-12-18',client_request_id:'ktc-test-v1-9701-2026-12-18'}}),/TEST_SEED_AUDIT_IDENTITY/);
 assert.deepEqual(writes,[]);
});
