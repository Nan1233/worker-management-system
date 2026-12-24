'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const dbPath = require.resolve('../config/db');

function buildFakeDb({ assignments = {}, batchOwner = 50, logs = [], batches = [], masterRows = [], masterAffectedRows = 1 } = {}) {
  const state = {
    getConnectionCount: 0,
    beginCount: 0,
    commitCount: 0,
    rollbackCount: 0,
    mutationSql: [],
    masterReads: [],
    masterUpdates: [],
    productInsertParams: null,
    nextInsertId: 100
  };

  function connection() {
    return {
      async beginTransaction() { state.beginCount += 1; },
      async commit() { state.commitCount += 1; },
      async rollback() { state.rollbackCount += 1; },
      release() {},
      async query(sql, params = []) {
        if (/^SELECT id, .* FROM (?:product_standards|defect_types|deduction_types|machines) WHERE process_id IN/i.test(sql)) {
          state.masterReads.push({ sql, beginCount: state.beginCount });
          return [masterRows, []];
        }
        if (/^UPDATE product_standards/i.test(sql)) {
          state.masterUpdates.push({ sql, params });
          return [{ affectedRows: masterAffectedRows }, []];
        }
        if (/^INSERT INTO excel_sync_batches/i.test(sql)) {
          state.mutationSql.push(sql);
          return [{ insertId: state.nextInsertId++ }, []];
        }
        if (/^INSERT INTO product_standards/i.test(sql)) {
          state.mutationSql.push(sql);
          state.productInsertParams = params;
          return [{ insertId: state.nextInsertId++ }, []];
        }
        if (/^INSERT INTO excel_sync_logs/i.test(sql) || /^UPDATE excel_sync_batches/i.test(sql)) {
          state.mutationSql.push(sql);
          return [{ affectedRows: 1 }, []];
        }
        throw new Error(`Unexpected connection SQL: ${sql}`);
      }
    };
  }

  const fake = {
    promise() {
      return {
        async query(sql, params = []) {
          // permissionService probes for the optional override tables; a count below 2 is the supported legacy-schema state.
          if (/information_schema\.tables/i.test(sql) && /role_permission_overrides/i.test(sql)) return [[{ total: 0 }], []];
          if (/manager_processes/i.test(sql)) {
            const actorId = Number(params[0]);
            return [(assignments[actorId] || []).map((process_id) => ({ process_id })), []];
          }
          if (/^SELECT \* FROM excel_sync_batches WHERE performed_by=\?/i.test(sql)) return [batches.filter(b => b.performed_by === params[0]).slice(0, params[1]), []];
          if (/^SELECT \* FROM excel_sync_batches ORDER BY/i.test(sql)) return [batches.slice(0, params[0]), []];
          if (/^SELECT batch_id, old_data, new_data FROM excel_sync_logs WHERE batch_id IN/i.test(sql)) return [logs.filter(l => params.includes(l.batch_id)), []];
          if (/SELECT id, performed_by FROM excel_sync_batches/i.test(sql)) return [[{id:1, performed_by:batchOwner}], []];
          if (/SELECT \* FROM excel_sync_logs/i.test(sql)) return [logs, []];
          throw new Error(`Unexpected pool SQL: ${sql}`);
        },
        async getConnection() {
          state.getConnectionCount += 1;
          return connection();
        }
      };
    }
  };
  return { fake, state };
}

function loadService(fakeDb) {
  delete require.cache[require.resolve('../services/excelMasterSyncService')];
  delete require.cache[require.resolve('../services/processAuthorizationService')];
  const old = require.cache[dbPath];
  require.cache[dbPath] = { id:dbPath, filename:dbPath, loaded:true, exports:fakeDb };
  const svc = require('../services/excelMasterSyncService');
  return {
    svc,
    restore() {
      delete require.cache[require.resolve('../services/excelMasterSyncService')];
      delete require.cache[require.resolve('../services/processAuthorizationService')];
      if (old) require.cache[dbPath] = old;
      else delete require.cache[dbPath];
    }
  };
}

const validPayload = (standard_output = 617.1) => ({
  entityType:'product_standards',
  rows:[{__rowNumber:2, process_id:1, product_code:'QC-1', standard_output, exclude_kqd_from_tt:0}],
  rejectOnInvalid:true,
  fileName:'master.xlsx'
});

test('F12 preview exposes field-specific invalid numeric error before any mutation', async () => {
  const {fake,state}=buildFakeDb();
  const {svc,restore}=loadService(fake);
  try {
    const result=await svc.preview(validPayload(''),{id:1,role:'admin'});
    assert.equal(result.invalid.length,1);
    assert.equal(result.invalid[0].code,'MASTER_NUMERIC_REQUIRED');
    assert.equal(result.invalid[0].field,'standard_output');
    assert.equal(state.beginCount,0);
    assert.equal(state.mutationSql.length,0);
  } finally { restore(); }
});

test('F12 apply revalidates and rejects blank required standard inside transaction before mutation', async () => {
  const {fake,state}=buildFakeDb();
  const {svc,restore}=loadService(fake);
  try {
    await assert.rejects(svc.apply(validPayload(''),{id:1,role:'admin'}),(e)=>e.statusCode===422 && e.code==='MASTER_VALIDATION_FAILED' && e.details?.invalid?.[0]?.code==='MASTER_NUMERIC_REQUIRED');
    assert.equal(state.getConnectionCount,1, 'one transaction connection');
    assert.equal(state.beginCount,1);
    assert.equal(state.rollbackCount,1);
    assert.equal(state.mutationSql.length,0);
  } finally { restore(); }
});

test('F12 apply preserves decimal standard in authoritative product_standards INSERT payload', async () => {
  const {fake,state}=buildFakeDb();
  const {svc,restore}=loadService(fake);
  try {
    const result=await svc.apply(validPayload(900.77),{id:1,role:'admin'});
    assert.equal(result.invalid.length,0);
    assert.equal(state.beginCount,1);
    assert.equal(state.commitCount,1);
    assert.equal(state.rollbackCount,0);
    assert.ok(Array.isArray(state.productInsertParams));
    assert.equal(state.productInsertParams[2],900.77); // process_id, product_code, standard_output
  } finally { restore(); }
});

test('F12 blank update cannot overwrite an existing standard with zero because apply rolls back before mutation', async () => {
  const {fake,state}=buildFakeDb();
  const {svc,restore}=loadService(fake);
  try {
    await assert.rejects(svc.apply(validPayload('   '),{id:1,role:'admin'}));
    assert.equal(state.beginCount,1);
    assert.equal(state.rollbackCount,1);
    assert.equal(state.mutationSql.length,0);
    assert.equal(state.productInsertParams,null);
  } finally { restore(); }
});

test('F12 F09 denies unauthorized process before deep invalid-standard preview is returned', async () => {
  const {fake,state}=buildFakeDb({assignments:{50:[1]}});
  const {svc,restore}=loadService(fake);
  try {
    const payload={...validPayload(''),rows:[{process_id:2,product_code:'MAI-X',standard_output:''}]};
    await assert.rejects(svc.preview(payload,{id:50,role:'manager'}),(e)=>e.statusCode===403 && e.code==='PROCESS_SCOPE_FORBIDDEN');
    assert.equal(state.getConnectionCount,0, 'authorization must fail before master data read/validation result');
    assert.equal(state.mutationSql.length,0);
  } finally { restore(); }
});

test('F12 authorized manager valid workbook can preview within own process', async () => {
  const {fake}=buildFakeDb({assignments:{50:[1]}});
  const {svc,restore}=loadService(fake);
  try {
    const result=await svc.preview(validPayload(1066.39),{id:50,role:'manager'});
    assert.equal(result.invalid.length,0);
    assert.equal(result.changes[0].newData.standard_output,1066.39);
  } finally { restore(); }
});

test('F12 requires authenticated actor for all service entry points', async () => {
  const {fake,state}=buildFakeDb();
  const {svc,restore}=loadService(fake);
  try {
    for (const invoke of [()=>svc.preview(validPayload()),()=>svc.apply(validPayload()),()=>svc.listBatches(),()=>svc.getBatchLogs(1)]) {
      await assert.rejects(invoke(), {statusCode:401,code:'AUTH_REQUIRED'});
    }
    assert.equal(state.getConnectionCount,0);
    assert.equal(state.mutationSql.length,0);
  } finally { restore(); }
});

test('F12 rejects worker role before accessing master data', async () => {
  const {fake,state}=buildFakeDb();
  const {svc,restore}=loadService(fake);
  try {
    await assert.rejects(svc.preview(validPayload(),{id:50,role:'worker'}),{statusCode:403,code:'ROLE_DENIED'});
    assert.equal(state.getConnectionCount,0);
  } finally { restore(); }
});

test('F12 manager cannot deactivate or force master changes', async () => {
  const {fake,state}=buildFakeDb({assignments:{50:[1]}});
  const {svc,restore}=loadService(fake);
  try {
    const actor={id:50,role:'manager'};
    await assert.rejects(svc.preview({...validPayload(),allowDeactivate:true},actor),{statusCode:403,code:'MASTER_DEACTIVATE_ADMIN_REQUIRED'});
    await assert.rejects(svc.apply({...validPayload(),force:true},actor),{statusCode:403,code:'MASTER_FORCE_ADMIN_REQUIRED'});
    assert.equal(state.getConnectionCount,0);
    assert.equal(state.mutationSql.length,0);
  } finally { restore(); }
});

test('F12 rejects non-boolean destructive options', async () => {
  const {fake,state}=buildFakeDb();
  const {svc,restore}=loadService(fake);
  try {
    await assert.rejects(svc.apply({...validPayload(),force:'true'},{id:1,role:'admin'}),{statusCode:400,code:'MASTER_SYNC_OPTION_INVALID'});
    assert.equal(state.beginCount,0);
  } finally { restore(); }
});

test('F12 history rejects invalid batch id', async () => {
  const {fake}=buildFakeDb();
  const {svc,restore}=loadService(fake);
  try {
    await assert.rejects(svc.getBatchLogs(1.5,{id:1,role:'admin'}),{statusCode:400,code:'MASTER_SYNC_BATCH_INVALID'});
  } finally { restore(); }
});

test('F12 history denies another manager batch', async () => {
  const {fake}=buildFakeDb({batchOwner:51,assignments:{50:[1]}});
  const {svc,restore}=loadService(fake);
  try {
    await assert.rejects(svc.getBatchLogs(1,{id:50,role:'manager'}),{statusCode:403,code:'PROCESS_SCOPE_FORBIDDEN'});
  } finally { restore(); }
});

test('F12 history pagination checks scope outside requested page', async () => {
  const {fake}=buildFakeDb({assignments:{50:[1]},logs:[{id:1,new_data:{process_id:1}},{id:2,new_data:{process_id:2}}]});
  const {svc,restore}=loadService(fake);
  try {
    await assert.rejects(svc.getBatchLogs(1,{id:50,role:'manager'},{page:1,pageSize:1}),{statusCode:403,code:'PROCESS_SCOPE_FORBIDDEN'});
  } finally { restore(); }
});

test('F12 admin history pagination preserves legacy response and validates bounds', async () => {
  const logs=[{id:1},{id:2},{id:3}];
  const {fake}=buildFakeDb({logs});
  const {svc,restore}=loadService(fake);
  try {
    const actor={id:1,role:'admin'};
    assert.deepEqual(await svc.getBatchLogs(1,actor),logs);
    assert.deepEqual(await svc.getBatchLogs(1,actor,{page:2,pageSize:2}),{rows:[logs[2]],pagination:{page:2,page_size:2,total:3,total_pages:2}});
    await assert.rejects(svc.getBatchLogs(1,actor,{page:1,pageSize:201}),{statusCode:400,code:'MASTER_SYNC_PAGINATION_INVALID'});
  } finally { restore(); }
});

test('F12 manager history list excludes revoked scope, foreign ownership and ambiguous logs', async () => {
  const batches = [1,2,3,4,5,6].map(id => ({id, performed_by:id===6?51:50}));
  const logs = [
    {batch_id:1,new_data:{process_id:1}},
    {batch_id:2,new_data:{process_id:2}},
    {batch_id:3,new_data:{process_id:1}},
    {batch_id:3,old_data:'broken JSON',new_data:{process_id:1}},
    {batch_id:4,new_data:{}},
    {batch_id:6,new_data:{process_id:1}}
  ];
  const {fake}=buildFakeDb({assignments:{50:[1]},batches,logs});
  const {svc,restore}=loadService(fake);
  try {
    assert.deepEqual(await svc.listBatches(50,{id:50,role:'manager'}),[batches[0]]);
    assert.deepEqual(await svc.listBatches(50,{id:1,role:'admin'}),batches);
  } finally { restore(); }
});

test('F12 manager without current assignments sees no history', async () => {
  const {fake}=buildFakeDb({batches:[{id:1,performed_by:50}],logs:[{batch_id:1,new_data:{process_id:1}}]});
  const {svc,restore}=loadService(fake);
  try { assert.deepEqual(await svc.listBatches(50,{id:50,role:'manager'}),[]); }
  finally { restore(); }
});

test('F12 detail rejects every ambiguous log even alongside valid scoped data', async () => {
  for (const invalid of [{new_data:'broken JSON'},{new_data:{}},{new_data:{process_id:true}},{new_data:{process_id:1.5}},{old_data:null,new_data:null},{old_data:{},new_data:{process_id:1}}]) {
    const {fake}=buildFakeDb({assignments:{50:[1]},logs:[{new_data:{process_id:1}},invalid]});
    const {svc,restore}=loadService(fake);
    try { await assert.rejects(svc.getBatchLogs(1,{id:50,role:'manager'}),{statusCode:403,code:'PROCESS_SCOPE_FORBIDDEN'}); }
    finally { restore(); }
  }
});

test('F12 detail permits valid owned history and rejects an empty batch for manager', async () => {
  for (const logs of [[{old_data:null,new_data:'{"process_id":1}'},{old_data:{process_id:1},new_data:{process_id:1}}],[]]) {
    const {fake}=buildFakeDb({assignments:{50:[1]},logs});
    const {svc,restore}=loadService(fake);
    try {
      if (logs.length) assert.deepEqual(await svc.getBatchLogs(1,{id:50,role:'manager'}),logs);
      else await assert.rejects(svc.getBatchLogs(1,{id:50,role:'manager'}),{statusCode:403,code:'PROCESS_SCOPE_FORBIDDEN'});
    } finally { restore(); }
  }
});

test('F12 apply reads master rows under lock inside the same transaction', async () => {
  const {fake,state}=buildFakeDb();
  const {svc,restore}=loadService(fake);
  try {
    await svc.apply(validPayload(),{id:1,role:'admin'});
    assert.equal(state.getConnectionCount,1);
    assert.equal(state.masterReads.length,1);
    assert.equal(state.masterReads[0].beginCount,1);
    assert.match(state.masterReads[0].sql,/FOR UPDATE$/);
    assert.equal(state.commitCount,1);
  } finally { restore(); }
});

test('F12 invalid workbook cannot deactivate master even with partial apply and force', async () => {
  const {fake,state}=buildFakeDb();
  const {svc,restore}=loadService(fake);
  try {
    await assert.rejects(svc.apply({...validPayload(''),rejectOnInvalid:false,allowDeactivate:true,force:true},{id:1,role:'admin'}),{code:'MASTER_VALIDATION_FAILED'});
    assert.equal(state.rollbackCount,1);
    assert.equal(state.commitCount,0);
    assert.equal(state.mutationSql.length,0);
  } finally { restore(); }
});

for (const action of ['UPDATE', 'REACTIVATE', 'DEACTIVATE']) {
  for (const affectedRows of [0, 1]) {
    test('FIX20 ' + action + ' scoped mutation affectedRows=' + affectedRows, async () => {
      const masterRows = [{ id: 77, process_id: 1, product_code: action === 'DEACTIVATE' ? 'OTHER' : 'QC-1', standard_output: 500, exclude_kqd_from_tt: 0, status: action === 'REACTIVATE' ? 'inactive' : 'active' }];
      const {fake,state}=buildFakeDb({masterRows,masterAffectedRows:affectedRows});
      const {svc,restore}=loadService(fake);
      try {
        const payload={...validPayload(900),allowDeactivate:action==='DEACTIVATE',force:action==='DEACTIVATE'};
        const run=()=>svc.apply(payload,{id:1,role:'admin'});
        if (affectedRows===0) await assert.rejects(run(),{statusCode:409,code:'MASTER_SYNC_CONFLICT'});
        else await run();
        assert.equal(state.masterUpdates.length,1);
        assert.match(state.masterUpdates[0].sql,/WHERE id = \? AND process_id = \?$/);
        assert.deepEqual(state.masterUpdates[0].params.slice(-2),[77,1]);
        assert.equal(state.commitCount,affectedRows);
        assert.equal(state.rollbackCount,1-affectedRows);
      } finally { restore(); }
    });
  }
}
