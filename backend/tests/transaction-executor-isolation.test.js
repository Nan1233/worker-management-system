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
