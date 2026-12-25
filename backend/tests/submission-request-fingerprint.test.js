'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {KEY,fingerprint,assertFingerprint,assertRestoreFingerprint}=require('../services/submissionRequestFingerprint');
test('request fingerprint ignores object key order and caller fingerprint but detects changed quantities',()=>{
 const a={worker_id:1,tt_ok:2,extra_data:{note:'x'}};
 const digest=fingerprint(a,[],[],[]);
 assert.equal(digest,fingerprint({extra_data:{[KEY]:'forged',note:'x'},tt_ok:2,worker_id:1},[],[],[]));
 assert.notEqual(digest,fingerprint({...a,tt_ok:3},[],[],[]));
 assert.notEqual(digest,fingerprint(a,[{quantity:1}],[],[]));
 assert.doesNotThrow(()=>assertFingerprint([{request_fingerprint:digest},{}],digest));
 assert.throws(()=>assertFingerprint([{request_fingerprint:digest},{request_fingerprint:'different'}],digest),{code:'CLIENT_REQUEST_PAYLOAD_MISMATCH'});
});
test('server-only top-level controls do not affect request fingerprint',()=>{
 const base={worker_id:1,tt_ok:2};
 assert.equal(fingerprint(base,[],[],[]),fingerprint({...base,_resolved_process_code:'CAN',_ktc_request_fingerprint_v1:'forged'},[],[],[]));
});

test('changed independent worker attendance cannot reuse the same request identity',()=>{
 const base={worker_id:1,worker_total_hours:8,worker_deduction_hours:1};
 assert.notEqual(fingerprint(base,[],[],[]),fingerprint({...base,worker_deduction_hours:2},[],[],[]));
});

test('approved version restore cannot remove, introduce or change request fingerprint',()=>{
 const current={[KEY]:'original',note:'current'};
 assert.doesNotThrow(()=>assertRestoreFingerprint(current,{[KEY]:'original',note:'old'}));
 assert.doesNotThrow(()=>assertRestoreFingerprint(null,{note:'legacy'}));
 assert.throws(()=>assertRestoreFingerprint(current,{note:'old'}),{code:'ROLLBACK_REQUEST_IDENTITY_MISMATCH'});
 assert.throws(()=>assertRestoreFingerprint(current,{[KEY]:'different'}),{code:'ROLLBACK_REQUEST_IDENTITY_MISMATCH'});
 assert.throws(()=>assertRestoreFingerprint(null,current),{code:'ROLLBACK_REQUEST_IDENTITY_MISMATCH'});
});
