'use strict';
// Indexed query retains the full JSON predicates and exact JS identity checks
// at the caller. Never cache report rows. Unknown/old schemas remain supported.
const baseline="SELECT id, status, client_request_id,\n                JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$._ktc_request_fingerprint_v1')) AS request_fingerprint,\n                JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.gc_group_request_id')) AS gc_group_request_id,\n                JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.machine_group_request_id')) AS machine_group_request_id\n           FROM production_reports_temp\n          WHERE worker_id=?\n            AND (client_request_id=?\n                 OR JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.gc_group_request_id'))=?\n                 OR JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.machine_group_request_id'))=?)\n          ORDER BY id ASC";
const gc="JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.gc_group_request_id'))";
const mai="JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.machine_group_request_id'))";
// A bounded prefix is an index filter only: retain the full original JSON
// predicate to reject prefix collisions and preserve long historical keys.
const prefix=expr=>"LEFT("+expr+",128)";
const projection=baseline.slice(0,baseline.indexOf('WHERE worker_id=?'));
const indexedSql=projection+"FORCE INDEX (idx_ktc_worker_request) WHERE worker_id=? AND client_request_id=? UNION DISTINCT "+projection+"FORCE INDEX (idx_ktc_gc_group) WHERE worker_id=? AND ktc_gc_group_prefix=LEFT(?,128) AND "+gc+"=? UNION DISTINCT "+projection+"FORCE INDEX (idx_ktc_mai_group) WHERE worker_id=? AND ktc_mai_group_prefix=LEFT(?,128) AND "+mai+"=? ORDER BY id ASC";
const canUseIndex=k=>/^[\x20-\x7e]{0,120}$/.test(k);

function isMissingIndexSchema(error) {
 return ['ER_BAD_FIELD_ERROR','ER_KEY_DOES_NOT_EXITS'].includes(error?.code)
   || [1054,1176].includes(Number(error?.errno));
}
function createLookup({now=Date.now}={}) {
 let unavailableUntil=0;
 return async function lookup(executor,query,workerId,key) {
  const old=[workerId,key,key,key];
  if(!canUseIndex(key)||now()<unavailableUntil)return query(executor,baseline,old);
  try {
   return await query(executor,indexedSql,[workerId,key,workerId,key,key,workerId,key,key]);
  } catch(error) {
   // These are statement preparation errors, not transaction/transport
   // errors; do not retry deadlocks, timeout or unknown commit outcomes.
   if(!isMissingIndexSchema(error))throw error;
   unavailableUntil=now()+60_000;
   return query(executor,baseline,old);
  }
 };
}
module.exports={createLookup,lookup:createLookup(),baseline,indexedSql,canUseIndex};
