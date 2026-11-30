'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { verifyDatabaseSchema, RUNTIME_REQUIRED_COLUMNS } = require('../services/databaseSchemaService');
function executor({ missingTable, missingColumn, fail, identityFail, badHealth, noDatabase } = {}) {
  const calls = [];
  const tables = Object.keys(RUNTIME_REQUIRED_COLUMNS).filter(t => t !== missingTable);
  return {calls, async query(sql, params = []) {
    calls.push({sql, params});
    if (sql.includes('SELECT DATABASE()')) { if (identityFail) throw new Error('connection timeout'); return [[{db_name:noDatabase ? null : 'worker_management_e2e',ok:badHealth ? 0 : 1}]]; }
    assert.equal(params[0], 'worker_management_e2e');
    if (sql.includes('information_schema.tables')) return [[...tables.map(TABLE_NAME=>({TABLE_NAME})),{TABLE_NAME:'legacy'}]];
    assert.deepEqual(params.slice(1), tables);
    if (sql.includes('information_schema.columns')) {
      if (fail) throw new Error('metadata query timeout');
      return [[...tables.flatMap(TABLE_NAME=>RUNTIME_REQUIRED_COLUMNS[TABLE_NAME].filter(COLUMN_NAME=>TABLE_NAME+'.'+COLUMN_NAME!==missingColumn).map(COLUMN_NAME=>({TABLE_NAME,COLUMN_NAME}))),{TABLE_NAME:'users',COLUMN_NAME:'extra'}]];
    }
    if (sql.includes('information_schema.statistics')) return [[{TABLE_NAME:'users',INDEX_NAME:'idx_example',COLUMN_NAME:'id',SEQ_IN_INDEX:1,NON_UNIQUE:1}]];
    throw new Error('Unexpected SQL');
  }};
}
async function workerVerify(options) {
  const old=globalThis.__KTC_CLOUDFLARE_WORKER;
  globalThis.__KTC_CLOUDFLARE_WORKER=true;
  const db=executor(options);
  try{return {result:await verifyDatabaseSchema({executor:db,startupOnly:options?.startupOnly}),calls:db.calls};}
  finally{if(old===undefined)delete globalThis.__KTC_CLOUDFLARE_WORKER;else globalThis.__KTC_CLOUDFLARE_WORKER=old;}
}
test('Worker schema validation batches metadata into exactly four queries',async()=>{
  const {result,calls}=await workerVerify();
  assert.equal(result.ready,true);
  assert.equal(calls.length,4);
  assert.ok(result.extraTables.includes('legacy'));
  assert.ok(result.extraColumns.includes('users.extra'));
  assert.ok(result.extraIndexes.includes('users.idx_example'));
});
test('Worker still fails closed on missing tables and columns',async()=>{
  const {result,calls}=await workerVerify({missingTable:'workers',missingColumn:'users.password'});
  assert.equal(result.ready,false);
  assert.equal(result.status,'DATABASE_CONTRACT_INVALID');
  assert.deepEqual(result.missingTables,['workers']);
  assert.deepEqual(result.missingColumns,['users.password']);
  assert.equal(calls.length,4);
});
test('Worker fails closed on metadata timeout',async()=>{
  const {result}=await workerVerify({fail:true});
  assert.equal(result.ready,false);
  assert.equal(result.status,'DATABASE_UNAVAILABLE');
  assert.equal(result.reason,'TIMEOUT');
});

test('independent Worker metadata reads overlap and still fail closed',async()=>{
  const old=globalThis.__KTC_CLOUDFLARE_WORKER;
  globalThis.__KTC_CLOUDFLARE_WORKER=true;
  const db=executor();
  const original=db.query.bind(db);
  let columnsPending=false, overlapped=false;
  db.query=async(sql,params)=>{
    if(sql.includes('information_schema.columns')){
      columnsPending=true;
      try {await new Promise(resolve=>setImmediate(resolve));return await original(sql,params);}
      finally{columnsPending=false;}
    }
    if(sql.includes('information_schema.statistics')) overlapped=columnsPending;
    return original(sql,params);
  };
  try{
    const result=await verifyDatabaseSchema({executor:db});
    assert.equal(result.ready,true);
    assert.equal(overlapped,true);
    assert.equal(db.calls.length,4);
  }finally{if(old===undefined)delete globalThis.__KTC_CLOUDFLARE_WORKER;else globalThis.__KTC_CLOUDFLARE_WORKER=old;}
});

test('Worker startup-only retains identity, tables and columns with exactly three queries',async()=>{
 const {result,calls}=await workerVerify({startupOnly:true});
 assert.equal(result.ready,true); assert.equal(calls.length,3);
 assert.match(calls[0].sql,/1 AS ok/); assert.equal(result.indexDiagnosticsCollected,false);
 assert.equal(typeof result.databaseLatencyMs,'number');
 assert.ok(result.extraTables.includes('legacy')); assert.ok(result.extraColumns.includes('users.extra'));
 assert.ok(calls.every(c=>!c.sql.includes('information_schema.statistics')));
});
test('Worker startup-only fails closed on missing table or column',async()=>{
 const {result}=await workerVerify({startupOnly:true,missingTable:'workers',missingColumn:'users.password'});
 assert.equal(result.ready,false); assert.equal(result.status,'DATABASE_CONTRACT_INVALID');
 assert.deepEqual(result.missingTables,['workers']); assert.deepEqual(result.missingColumns,['users.password']);
});
test('Worker startup-only rejects unavailable database and invalid health results',async()=>{
 for(const options of [{identityFail:true},{badHealth:true},{noDatabase:true},{fail:true}]){
  const {result}=await workerVerify({startupOnly:true,...options});
  assert.equal(result.ready,false); assert.equal(result.status,'DATABASE_UNAVAILABLE');
 }
});
