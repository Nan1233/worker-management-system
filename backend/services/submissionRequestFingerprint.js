'use strict';
const {createHash}=require('node:crypto');
const {parseExtraData}=require('../../shared/productionMetricPrimitives.cjs');
const KEY='_ktc_request_fingerprint_v1';
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'&&! (value instanceof Date)?Object.fromEntries(Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>[k,canonical(value[k])])):value;
function fingerprint(data,defects,deductions,machineLines){
 const extra=parseExtraData(data.extra_data,true);
 delete extra[KEY];
 const input={...data,extra_data:extra};
 for(const k of Object.keys(input))if(k.startsWith('_')||['client_request_id','duplicate_confirmation_token','force_create','logical_duplicate_key'].includes(k))delete input[k];
 return createHash('sha256').update(JSON.stringify(canonical([input,defects,deductions,machineLines]))).digest('hex');
}
function assertFingerprint(rows,expected){
 for(const row of rows){
  // Legacy reports have no immutable request fingerprint; retain historical retry behavior.
  if(row.request_fingerprint!=null && row.request_fingerprint!==expected)
   throw Object.assign(new Error('Mã yêu cầu đã được sử dụng cho nội dung báo cáo khác. Hãy kiểm tra báo cáo đã gửi.'),{status:409,code:'CLIENT_REQUEST_PAYLOAD_MISMATCH',isPublic:true});
 }
}
// Edits may change business metadata, but never the identity of the original submission.
function preserveFingerprint(previous,incoming){
 const next={...parseExtraData(incoming,true)};
 delete next[KEY];
 const original=parseExtraData(previous,true);
 if(Object.prototype.hasOwnProperty.call(original,KEY))next[KEY]=original[KEY];
 return next;
}
// A historical version cannot replace or remove the original request identity.
// Old snapshots remain restorable when neither current nor target has a fingerprint.
function assertRestoreFingerprint(previous,target){
 const original=parseExtraData(previous,true)[KEY]??null;
 const restored=parseExtraData(target,true)[KEY]??null;
 if(original!==restored)
  throw Object.assign(new Error('Phiên bản không khớp định danh yêu cầu gửi báo cáo ban đầu.'),{status:422,code:'ROLLBACK_REQUEST_IDENTITY_MISMATCH',isPublic:true});
}
module.exports={KEY,fingerprint,assertFingerprint,preserveFingerprint,assertRestoreFingerprint};
