'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {KEY,fingerprint,assertFingerprint}=require('../services/submissionRequestFingerprint');
test('request fingerprint ignores object key order and caller fingerprint but detects changed quantities',()=>{
 const a={worker_id:1,tt_ok:2,extra_data:{note:'x'}};
 const digest=fingerprint(a,[],[],[]);
 assert.equal(digest,fingerprint({extra_data:{[KEY]:'forged',note:'x'},tt_ok:2,worker_id:1},[],[],[]));
 assert.notEqual(digest,fingerprint({...a,tt_ok:3},[],[],[]));
 assert.notEqual(digest,fingerprint(a,[{quantity:1}],[],[]));
 assert.doesNotThrow(()=>assertFingerprint([{request_fingerprint:digest},{}],digest));
 assert.throws(()=>assertFingerprint([{request_fingerprint:digest},{request_fingerprint:'different'}],digest),{code:'CLIENT_REQUEST_PAYLOAD_MISMATCH'});
});
test('child totals resolve canonical and legacy process IDs without supplied code',()=>{
 const {validateChildTotals}=require('../domain/productionTempChildTotals');
 for(const id of [6,7,9,60003,60004,60005]) assert.throws(()=>validateChildTotals({process_id:id,tt_ng:1},[{quantity:1.1}],[]),{code:'NG_DETAIL_QUANTITY_INVALID'});
 for(const id of [8,60002]) assert.doesNotThrow(()=>validateChildTotals({process_id:id,tt_ng:.15},[{quantity:.15}],[]));
});

test('server-only top-level controls do not affect request fingerprint',()=>{
 const base={worker_id:1,tt_ok:2};
 assert.equal(fingerprint(base,[],[],[]),fingerprint({...base,_resolved_process_code:'CAN',_ktc_request_fingerprint_v1:'forged'},[],[],[]));
});
