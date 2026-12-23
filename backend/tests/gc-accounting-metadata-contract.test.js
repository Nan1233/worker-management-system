'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {groupId,assertGcRestoreIdentity}=require('../services/gcAccountingSnapshotService');
const gc=(extra_data)=>({process_id:1,operation_mode:'MACHINE',worker_id:1,work_date:'2026-12-23',shift:'A',extra_data});
test('malformed historical GC extra_data is treated as unknown for read, not a thrown parse error',()=>{
 assert.equal(groupId(gc('{bad-json')),null);
 assert.equal(groupId(gc(null)),null);
 assert.equal(groupId(gc(JSON.stringify({gc_group_request_id:'group-1'}))),'group-1');
});
test('GC restore refuses a malformed group identity rather than treating two parse failures as equal',()=>{
 assert.throws(()=>assertGcRestoreIdentity(gc('{bad-json'),gc('{bad-json')),{code:'GC_GROUP_METADATA_INVALID'});
 assert.throws(()=>assertGcRestoreIdentity(gc('{}'),gc('[]')),{code:'GC_GROUP_METADATA_INVALID'});
 assert.doesNotThrow(()=>assertGcRestoreIdentity(gc('{}'),gc('{}')));
});
