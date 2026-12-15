const test = require('node:test');
const assert = require('node:assert/strict');
const dbPath = require.resolve('../config/db');
let poolCalls = 0;
const poolError = new Error('Unexpected global pool access');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  query(sql, params, cb) { poolCalls++; cb(poolError); },
  promise() { return { query: async () => { poolCalls++; throw poolError; }, getConnection: async () => { poolCalls++; throw poolError; } }; }
}};
const { validateMasterData } = require('../services/reportBusinessValidationService');
const { createProcessExtraDataValidator } = require('../services/processExtraDataValidationService');
const { getEffectivePermissions, hasPermission, clearPermissionCache } = require('../services/permissionService');
const base = {workerId: 7, processId: 60006, machineNo: '', productName: '', allowEmptyMachine: true, workDate: '2026-12-01'};

test('transaction master validation reads only injected executor and propagates failure', async () => {
  const calls = [];
  const query = async (sql, params) => {
    calls.push({sql, params});
    if (/worker_processes/.test(sql)) return [{assigned: 1}];
    if (/FROM processes/.test(sql)) return [{process_code:'CVK'}];
    throw new Error('Unexpected SQL: '+sql);
  };
  const result = await validateMasterData(base, {query});
  assert.equal(result.valid, true);
  assert.equal(calls.length, 2);
  const failure = new Error('transaction failed');
  await assert.rejects(validateMasterData(base, {query: async () => { throw failure; }}), e => e === failure);
  assert.equal(poolCalls, 0);
});

test('DO extra-data validation uses injected query and fails closed', async () => {
  const validate = createProcessExtraDataValidator({query: async (sql, params) => {
    assert.match(sql, /FROM machines/);
    assert.deepEqual(params, ['M01']);
    return [{machine_code:'M01'}];
  }});
  const result = await validate({processCode:'DO',extraData:{grinding_machine_no:'M01'}});
  assert.equal(result.valid, true);
  assert.equal(result.extraData.grinding_machine_no, 'M01');
  assert.equal(poolCalls, 0);
});

test('transaction permission resolution does not cache uncommitted overrides or fall back to pool', async () => {
  const user = {id: 91234,role:'manager'};
  clearPermissionCache(user.id);
  let reads = 0;
  const query = async (sql) => {
    reads++;
    if (/information_schema/.test(sql)) return [{total:2}];
    if (/role_permission_overrides/.test(sql)) return [{permission_code:'DASHBOARD_VIEW',allowed:0,override_scope:'user'}];
    throw new Error('Unexpected SQL');
  };
  await getEffectivePermissions(user, {query});
  await hasPermission(user,'DASHBOARD_VIEW',{query});
  assert.equal(reads,4);
  assert.equal(poolCalls,0);
  const failure = new Error('transaction permission read failed');
  await assert.rejects(getEffectivePermissions(user,{query:async()=>{throw failure;}}), e=>e===failure);
  assert.equal(poolCalls,0);
  await assert.rejects(getEffectivePermissions(user), e=>e===poolError);
  assert.equal(poolCalls,1);
  assert.equal(await hasPermission({role:'admin'},'DASHBOARD_VIEW',{query:async()=>{throw failure;}}),true);
});

const readModel = require('../models/productionTempReadModel');
const { createMachineLineValidator } = require('../services/machineLineValidationService');
const { createStandardResolver } = require('../services/standardResolutionService');
const { withApprovedReportTransaction } = require('../services/approvedReportTransaction');

test('standard resolver uses injected query for historical standard lookup', async () => {
  const before = poolCalls;
  const failure = new Error('standard executor unavailable');
  let calls = 0;
  const resolver = createStandardResolver({query: async () => { calls++; throw failure; }});
  await assert.rejects(resolver.resolveProduct({processId:2,productCode:'P01',workDate:'2026-12-01'}), e => e === failure);
  assert.equal(calls,1);
  assert.equal(poolCalls,before);
});

test('machine validator propagates executor failure without acquiring a pool connection', async () => {
  const before = poolCalls;
  const failure = new Error('machine executor unavailable');
  let calls = 0;
  const validate = createMachineLineValidator({query:async()=>{calls++;throw failure;}});
  await assert.rejects(validate({processId:2,machineLines:[{machine_code:'M01',product_code:'P01',ok_quantity:1,ng_quantity:1,defects:[{defect_type_id:1,quantity:1}]}],workDate:'2026-12-01',operationMode:'MACHINE'}),e=>e===failure);
  assert.equal(calls,1);
  assert.equal(poolCalls,before);
});

test('pending detail and machine line reads use the same transaction executor', async () => {
  const before = poolCalls;
  const calls = [];
  const executor = {__ktcTransactionActive:true,query(sql,params,cb){
    calls.push(sql);
    assert.deepEqual(params,[42]);
    if (/FROM production_reports_temp pr/.test(sql)) return cb(null,[{id:42,process_id:2,tt_ng:0}]);
    if (/FROM production_temp_(defects|deductions|machine_lines)/.test(sql)) return cb(null,[]);
    cb(new Error('Unexpected SQL: '+sql));
  }};
  const detail = await readModel.getDetail(42,{executor});
  assert.equal(detail.id,42);
  assert.equal(calls.length,4);
  assert.ok(calls.some(sql=>/production_temp_machine_lines/.test(sql)));
  assert.equal(poolCalls,before);
  const failure = new Error('detail executor unavailable');
  await assert.rejects(readModel.getDetail(42,{executor:{query(sql,params,cb){cb(failure);}}}),e=>e===failure);
  assert.equal(poolCalls,before);
});

test('failed validation rolls back and releases without mutation or commit', async () => {
  const events = [];
  const failure = new Error('validation failed');
  let released = false;
  const connection = {
    async beginTransaction(){events.push('begin');},
    async query(){assert.equal(released,false);events.push('validate');throw failure;},
    async commit(){events.push('commit');},
    async rollback(){events.push('rollback');},
    release(){released=true;events.push('release');}
  };
  const db = {promise:()=>({getConnection:async()=>{events.push('acquire');return connection;}})};
  await assert.rejects(withApprovedReportTransaction(db,42,async conn=>{
    await validateMasterData(base,{query:async(sql,params)=>(await conn.query(sql,params))[0]});
    events.push('mutation');
  }),e=>e===failure);
  assert.equal(events.filter(x=>x==='acquire').length,1);
  assert.deepEqual(events.slice(-2),['rollback','release']);
  assert.ok(!events.includes('mutation'));
  assert.ok(!events.includes('commit'));
});
