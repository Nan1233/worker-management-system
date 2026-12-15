'use strict';
// Behavioural guard for the Cloudflare Workers subrequest budget: every SQL statement (and every
// BEGIN/COMMIT/ROLLBACK) of POST /api/production-temp is one TiDB HTTP subrequest.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function setup({ supportsBeginIsolation, dailyHours = 0, existingRequest = false, processCode = 'EP', enableDailyHours = false, writeFailure = null }) {
  const log = [];
  let nextId = 1000;
  let held = false;
  let failedWrite = false;
  const insertedRequests = new Map();
  const insertedReportIds = [];
  const answer = (rawSql, inTransaction = false, params = []) => {
    const sql = String(rawSql).replace(/\s+/g, ' ');
    if (/KTC_BATCH_ID_LOOKUP/.test(sql)) {
      const columns = sql.match(/INSERT INTO production_reports_temp \(([^)]+)\)/i)[1].split(',').map(x=>x.trim());
      const stride = columns.length - 1; // status is a SQL literal
      const requestIndex = columns.indexOf('client_request_id');
      const workerIndex = columns.indexOf('worker_id');
      assert.ok(requestIndex >= 0 && workerIndex >= 0 && params.length % stride === 0);
      for (let i=0;i<params.length;i+=stride) {
        const key = JSON.stringify([Number(params[i+workerIndex]),params[i+requestIndex]]);
        assert.ok(!insertedRequests.has(key));
        insertedRequests.set(key, ++nextId);
        insertedReportIds.push(nextId);
      }
      return {insertId:0, affectedRows:params.length/stride};
    }
    if (/SELECT id, client_request_id FROM production_reports_temp/i.test(sql) && /client_request_id IN/i.test(sql)) {
      return params.slice(1).flatMap(client_request_id => {
        const id = insertedRequests.get(JSON.stringify([Number(params[0]),client_request_id]));
        return id ? [{id,client_request_id}] : [];
      }).reverse();
    }
    if (/SELECT t\.\*/i.test(sql) && /_ktc_audit_max_version/.test(sql)) return params.filter(id => insertedReportIds.includes(Number(id))).map(id => ({ id, _ktc_audit_max_version: 0 }));
    if (/LAST_INSERT_ID/i.test(sql)) return [{ insertId: nextId }];
    if (/SUM\((?:group_hours|counted_hours)\)/i.test(sql)) return [{ counted_hours: inTransaction ? dailyHours : 0 }];
    if (/training_percent FROM workers/i.test(sql)) return [{ training_percent: 100 }];
    if (/FROM processes/i.test(sql)) return [{ process_code: processCode }];
    if (/FROM defect_types/i.test(sql)) return [{ id: 1, defect_code: 'a', defect_name: 'a' }];
    if (/FROM deduction_types/i.test(sql)) return [{ id: 1, deduction_code: 'd', deduction_name: 'Deduction' }];
    if ((existingRequest || (failedWrite && writeFailure?.recover)) && /FROM production_reports_temp/i.test(sql) && /client_request_id=\?/i.test(sql)) return [{ id: 77, status: 'pending', client_request_id: 'req-1' }];
    if (/^\s*INSERT/i.test(sql)) { nextId += 1; if (/^\s*INSERT\s+INTO\s+production_reports_temp\b/i.test(sql)) insertedReportIds.push(nextId); return { insertId: /duplicate_locks/.test(sql) ? 0 : nextId, affectedRows: 1 }; }
    return [];
  };
  const record = (sql) => log.push(String(sql).replace(/\s+/g, ' ').trim());
  const conn = {
    supportsBeginIsolation,
    query(sql, params, cb) {
      if (typeof params === 'function') cb = params;
      record(sql);
      if (writeFailure && !failedWrite && /^\s*INSERT\s+INTO\s+production_reports_temp\b/i.test(sql)) {
        failedWrite = true;
        return setImmediate(() => cb(Object.assign(new Error('synthetic write failure'), writeFailure.error)));
      }
      const r = answer(sql, true, Array.isArray(params) ? params : []);
      setImmediate(() => cb(null, r, []));
    },
    beginTransaction(a, b) { const cb = typeof a === 'function' ? a : b; record(`BEGIN${a && typeof a === 'object' ? ` ${a.isolation}` : ''}`); setImmediate(() => cb(null)); },
    commit(cb) { record('COMMIT'); setImmediate(() => cb(null)); },
    rollback(cb) { record('ROLLBACK'); setImmediate(() => cb(null)); },
    release() { held = false; },
  };
  const fakeDb = {
    getConnection(cb) { assert.equal(held, false); held = true; setImmediate(() => cb(null, conn)); },
    query(sql, p, cb) {
      if (writeFailure && failedWrite) assert.equal(held, false, 'recovery must not hold the only pool connection');
      record(sql);
      (typeof p === 'function' ? p : cb)(null, answer(sql, false, Array.isArray(p) ? p : []), []);
    }
  };
  const target = require.resolve('../services/productionTempSubmissionService');
  // These modules capture config/db at require time, so each scenario needs a fresh copy.
  for (const name of ['../models/productionTempDailyHoursPolicy', '../models/productionTempCreateModel', '../services/productionTempSubmissionService', '../models/productionTempModelShared', '../services/productionTempDailyHoursReadService', '../services/factoryMachineRuleService', '../services/trainingSnapshotService', '../services/auditService', '../services/productionTempSubmissionAuditService']) {
    try { delete require.cache[require.resolve(name)]; } catch { /* optional module */ }
  }
  const original = Module._load;
  Module._load = function (request, parent, ...rest) {
    if (/config\/db$/.test(request)) return fakeDb;
    if (enableDailyHours && /utils\/dailyHoursLimit$/.test(request)) {
      return { ...original.call(this, request, parent, ...rest), DAILY_HOURS_ENFORCEMENT_ENABLED: true };
    }
    return original.call(this, request, parent, ...rest);
  };
  let Model;
  try { Model = require(target); } finally { Module._load = original; }
  return { Model, log };
}

const baseData = () => ({ worker_id: 7, process_id: 3, work_date: '2026-10-23', shift: 'DAY', client_request_id: 'req-1', actual_time: 4, total_time: 4, deduction_time: 0.5, tt_ok: 10, tt_ng: 1, operation_mode: 'MANUAL', product_name: 'P1', extra_data: {} });
const machineLine = (i) => ({ machine_code: `M${i}`, product_code: 'P1', machine_time_hours: 1, ok_quantity: 5, ng_quantity: 1, defects: [{ defect_type_id: 1, defect_code: 'a', defect_name: 'a', quantity: 1 }], deductions: [] });
const run = (Model, extra = {}) => Model.createCompleteReport({ data: baseData(), defects: [{ defect_type_id: 1, quantity: 1 }], deductions: [{ deduction_type_id: 1, hours: 0.5 }], machineLines: [], audit: { userId: 9 }, ...extra });

test('Worker path: READ COMMITTED travels with BEGIN, no separate SET TRANSACTION subrequest', async () => {
  const { Model, log } = setup({ supportsBeginIsolation: true });
  await run(Model);
  assert.ok(log.includes('BEGIN READ COMMITTED'));
  assert.ok(!log.some((sql) => /SET TRANSACTION/i.test(sql)));
});

test('Non-Worker (pooled MySQL) path keeps SET TRANSACTION before BEGIN', async () => {
  const { Model, log } = setup({ supportsBeginIsolation: false });
  await run(Model);
  const isolationIndex = log.findIndex((sql) => /SET TRANSACTION ISOLATION LEVEL READ COMMITTED/i.test(sql));
  assert.ok(isolationIndex >= 0, 'pooled MySQL path must set READ COMMITTED before its parent transaction');
  assert.equal(log[isolationIndex + 1], 'BEGIN');
});

test('no LAST_INSERT_ID lookup for hash-keyed duplicate locks, no cleanup queries for a new report, process_code read once', async () => {
  const { Model, log } = setup({ supportsBeginIsolation: true });
  await run(Model);
  assert.equal(log.filter((sql) => /LAST_INSERT_ID/i.test(sql)).length, 0, 'the fake driver already returns insertId; duplicate-lock rows must not request LAST_INSERT_ID');
  assert.equal(log.filter((sql) => /^(SELECT id, machine_event_id, machine_code|DELETE FROM production_temp_machine_(lines|defects))/i.test(sql)).length, 0);
  assert.equal(log.filter((sql) => /^SELECT process_code FROM processes/i.test(sql)).length, 1);
});

test('transaction stays safely below Cloudflare Free subrequest budget for 0 and 4 machine lines', async () => {
  const none = setup({ supportsBeginIsolation: true });
  await run(none.Model);
  assert.ok(none.log.length <= 40, `got ${none.log.length}`);
  // Four lines remain a valid budget fixture on Mài; Ép now correctly enforces
  // its one-machine business rule and must not be used to test four-line work.
  const four = setup({ supportsBeginIsolation: true, processCode: 'MAI' });
  await run(four.Model, { machineLines: [0, 1, 2, 3].map(machineLine) });
  assert.ok(four.log.length <= 40, `got ${four.log.length}`);
});

test('12-hour daily limit is still enforced and the transaction is rolled back without inserting', async () => {
  const { Model, log } = setup({ supportsBeginIsolation: true, dailyHours: 9, enableDailyHours: true });
  await assert.rejects(() => run(Model), (error) => error.code === 'DAILY_WORKING_HOURS_LIMIT_EXCEEDED' && error.status === 422);
  assert.equal(log.at(-1), 'ROLLBACK');
  assert.ok(!log.some((sql) => /^INSERT INTO production_reports_temp/i.test(sql)));
});

test('GC daily cap counts machine_time_hours minus deductions when actual_time_hours is absent', async () => {
  const { Model, log } = setup({ supportsBeginIsolation: true, dailyHours: 9, processCode: 'GC', enableDailyHours: true });
  const data = { ...baseData(), actual_time: 0, deduction_time: 0, tt_ng: 0, _daily_hours_machine_lines: [{ machine_time_hours: 4, deduction_time_hours: 0.5 }] };
  await assert.rejects(
    () => Model.createCompleteReport({ data, defects: [], deductions: [], machineLines: [{ machine_time_hours: 4, deduction_time_hours: 0.5 }], audit: { userId: 9 } }),
    (error) => error.code === 'DAILY_WORKING_HOURS_LIMIT_EXCEEDED' && error.status === 422
  );
  assert.equal(log.at(-1), 'ROLLBACK');
  assert.ok(!log.some((sql) => /^INSERT INTO production_reports_temp/i.test(sql)));
});

test('re-submitting the same client_request_id returns the existing report and writes nothing', async () => {
  const { Model, log } = setup({ supportsBeginIsolation: true, existingRequest: true });
  const result = await run(Model);
  assert.equal(result.duplicate, true);
  assert.equal(result.id, 77);
  assert.ok(!log.some((sql) => /^INSERT INTO production_reports_temp/i.test(sql)));
  assert.ok(!log.some((sql) => sql.startsWith('BEGIN')), 'idempotent retry should return before opening a transaction');
});

test('a brand-new report never reads or deletes old machine lines (isNewReport is passed by the submission service)', () => {
  const fs = require('node:fs');
  const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'services', 'productionTempSubmissionService.js'), 'utf8');
  const calls = source.match(/createModel\.replaceMachineLines\([^)]*\)/g) || [];
  assert.ok(calls.length >= 1);
  assert.match(source, /createModel\.replaceMachineLinesBatch\(/);
  for (const call of calls) assert.match(call, /\{ isNewReport: true, processId: data\.process_id \}/, call);
});

test('validated controller process metadata avoids repeat SQL; raw metadata cannot bypass lookup', async () => {
  const verified = setup({ supportsBeginIsolation: true, processCode: 'EP' });
  const input = { data: baseData(), defects: [{ defect_type_id: 1, quantity: 1 }], deductions: [{ deduction_type_id: 1, hours: 0.5 }], machineLines: [], audit: { userId: 9 } };
  await verified.Model.createValidatedReport(input, 'EP');
  assert.equal(verified.log.filter(sql => /^SELECT process_code FROM processes/i.test(sql)).length, 0);
  const raw = setup({ supportsBeginIsolation: true, processCode: 'EP' });
  await run(raw.Model, { data: { ...baseData(), process_code: 'MAI', _resolved_process_code: 'MAI' }, validatedProcessCode: 'MAI' });
  assert.equal(raw.log.filter(sql => /^SELECT process_code FROM processes/i.test(sql)).length, 1);
  const enabled = setup({ supportsBeginIsolation: true, processCode: 'EP', dailyHours: 9, enableDailyHours: true });
  await assert.rejects(() => enabled.Model.createValidatedReport({ ...input, data: baseData() }, 'EP'), error => error.code === 'DAILY_WORKING_HOURS_LIMIT_EXCEEDED');
  assert.equal(enabled.log.at(-1), 'ROLLBACK');
});

test('forged internal flags cannot bypass locked daily-hours check or redirect process grouping',async()=>{
 const {Model,log}=setup({supportsBeginIsolation:true,processCode:'EP',enableDailyHours:true,dailyHours:9});
 await assert.rejects(()=>run(Model,{data:{...baseData(),process_code:'MAI',_resolved_process_code:'MAI',_skip_daily_hours_enforcement:true,_daily_hours_machine_lines:[]}}),error=>error.code==='DAILY_WORKING_HOURS_LIMIT_EXCEEDED');
 assert.equal(log.filter(sql=>/^SELECT process_code FROM processes/i.test(sql)).length,1);
 assert.equal(log.at(-1),'ROLLBACK');
 assert.ok(!log.some(sql=>/^INSERT INTO production_reports_temp/i.test(sql)));
});

test('split submission reuses exactly the child payload validated before transaction acquisition',()=>{
 const fs=require('node:fs');const source=fs.readFileSync(require('node:path').join(__dirname,'../services/productionTempSubmissionService.js'),'utf8');
 assert.equal((source.match(/splitMachineLinePayload\(data,/g)||[]).length,1);
 assert.ok(source.indexOf('preResolvedChildren.push({ childData, resolved })')<source.indexOf('const parentConnection = await getConnection()'));
 assert.match(source,/const groupedChildren = preResolvedChildren;/);
 assert.match(source,/groupedChildren.map\(\(item\) => item.childData\)/);
});

test('audit snapshot and next version share one read; all three audit writes remain transactional',async()=>{
 const Module=require('node:module');const path=require('node:path');const file=path.resolve(__dirname,'../services/productionTempSubmissionAuditService.js');
 const loaded=new Module(file,module);loaded.filename=file;loaded.paths=module.paths;const original=loaded.require.bind(loaded);const calls=[];let snapshot;let fail=false;
 const connection={release(){calls.push('release');}};
 loaded.require=id=>id==='../models/productionTempModelShared'?{getConnection:async()=>connection,beginTransaction:async()=>calls.push('begin'),commit:async()=>calls.push('commit'),query:async(ex,sql,params)=>{assert.equal(ex,connection);calls.push(sql);if(sql.includes('SELECT t.*'))return [{id:41,tt_ok:12.35,_ktc_audit_max_version:3}];if(sql.includes('INSERT INTO report_versions')){assert.equal(params[2],4);snapshot=JSON.parse(params[3]);}if(fail&&sql.includes('INSERT INTO activity_logs'))throw Error('audit failure');return [];}}:original(id);
 loaded._compile(require('node:fs').readFileSync(file,'utf8'),file);
 const write=loaded.exports.createSubmissionAuditWriter(async()=>calls.push('rollback'));
 const input={tempIds:[41],audit:{userId:9},data:{process_id:8},requestIds:['synthetic']};
 await write(input);assert.equal(calls.filter(x=>x.startsWith('SELECT')).length,4);assert.equal(calls.filter(x=>x.startsWith('INSERT')).length,3);assert.deepEqual(calls.slice(-2),['commit','release']);assert.deepEqual(snapshot,{id:41,tt_ok:12.35,defects:[],deductions:[],machine_lines:[]});
 calls.length=0;fail=true;await assert.rejects(()=>write(input),/audit failure/);assert.deepEqual(calls.slice(-2),['rollback','release']);assert.ok(!calls.includes('commit'));
});

test('duplicate-write recovery reads only after releasing the rolled-back transaction connection', async () => {
  const { Model, log } = setup({ supportsBeginIsolation: true, writeFailure: { error: { code: 'ER_DUP_ENTRY' }, recover: true } });
  const result = await run(Model);
  assert.equal(result.id, 77);
  assert.equal(result.duplicate, true);
  assert.ok(log.includes('ROLLBACK'));
  assert.equal(log.filter(sql => sql.startsWith('BEGIN')).length, 1);
  assert.ok(!log.some(sql => /^INSERT INTO report_versions/i.test(sql)));
});

test('duplicate write without a recoverable row still propagates the persistence failure', async () => {
  const { Model, log } = setup({ supportsBeginIsolation: true, writeFailure: { error: { code: 'ER_DUP_ENTRY' }, recover: false } });
  await assert.rejects(() => run(Model), error => error.code === 'REPORT_PERSIST_FAILED' && error.status === 500 && error.isPublic === true && !error.message.includes('ER_DUP_ENTRY'));
  assert.ok(log.includes('ROLLBACK'));
  assert.ok(!log.some(sql => /^INSERT INTO report_versions/i.test(sql)));
});


test('four MAI lines resolve scoped NG and deductions with one lookup per catalogue before BEGIN', async () => {
 const { Model, log } = setup({ supportsBeginIsolation: true, processCode: 'MAI' });
 const lines = [0,1,2,3].map(i=>({...machineLine(i), deduction_time_hours:0.25, actual_time_hours:0.75, deductions:[{deduction_type_id:1,hours:.25}]}));
 await run(Model,{data:{...baseData(), operation_mode:'MACHINE', total_time:4, actual_time:3, deduction_time:1, tt_ok:20, tt_ng:4}, defects:[{defect_type_id:1,quantity:4}], deductions:[{deduction_type_id:1,hours:1}], machineLines:lines});
 const preflight=log.slice(0,log.findIndex(sql=>sql.startsWith('BEGIN')));
 assert.equal(preflight.filter(sql=>/FROM defect_types/i.test(sql)).length,1);
 assert.equal(preflight.filter(sql=>/FROM deduction_types/i.test(sql)).length,1);
});


test('CREATE audit writes precede the sole commit, including batched MAI', async () => {
  for (const processCode of ['EP', 'MAI']) {
    const { Model, log } = setup({ supportsBeginIsolation: true, processCode });
    await run(Model, processCode === 'MAI' ? { machineLines: [0,1,2,3].map(machineLine) } : {});
    assert.equal(log.filter(x => x.startsWith('BEGIN')).length, 1);
    assert.equal(log.filter(x => x === 'COMMIT').length, 1);
    for (const table of ['report_versions','report_action_logs','activity_logs']) {
      const writes = log.filter(x => x.startsWith('INSERT INTO ' + table + ' '));
      assert.equal(writes.length, 1, table);
      assert.ok(log.indexOf(writes[0]) < log.indexOf('COMMIT'));
    }
    assert.ok(log.length <= 40, String(log.length));
  }
});
