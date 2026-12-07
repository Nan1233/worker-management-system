'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { executeKtcMasterDataQuery } = require('../services/chatgptMasterDataQueries');

function fakeExecutor(rows = []) {
  const calls = [];
  return {
    calls,
    promise() { return { query: async (sql, params) => { calls.push({sql,params}); return [rows, []]; } }; }
  };
}
const actor = { id: 7, role: 'manager' };
const scope = { type: 'LIMITED', processIds: new Set([1, 3]) };

test('worker directory is limited to manager assigned processes and returns minimal fields', async () => {
  const executor = fakeExecutor([{worker_code:'1234',full_name:'A'}]);
  const result = await executeKtcMasterDataQuery({queryId:'workers.directory',filters:{worker_code:'1234'},scope,actor,executor});
  assert.equal(result.data[0].worker_code,'1234');
  assert.match(executor.calls[0].sql,/worker_processes/);
  assert.match(executor.calls[0].sql,/manager_processes/);
  assert.match(executor.calls[0].sql,/wp\.process_id IN \(\?,\?\)/);
  assert.deepEqual(executor.calls[0].params,[7,'1234',1,3]);
  assert.doesNotMatch(executor.calls[0].sql,/w\.phone|u\.username|u\.role/);
});

test('machine list is process-filtered and returns active master fields only', async () => {
  const executor = fakeExecutor([{machine_code:'5'}]);
  await executeKtcMasterDataQuery({queryId:'machines.by_process',filters:{process_id:1},scope,actor,executor});
  assert.match(executor.calls[0].sql,/m\.status='active'/);
  assert.deepEqual(executor.calls[0].params,[1]);
});

test('standards list preserves GC zero-output exception and machine-specific mapping', async () => {
  const executor = fakeExecutor([]);
  await executeKtcMasterDataQuery({queryId:'standards.by_process',filters:{process_id:1},scope,actor,executor});
  assert.match(executor.calls[0].sql,/XUATNHAP/);
  assert.match(executor.calls[0].sql,/product_machine_standards/);
  assert.deepEqual(executor.calls[0].params,[1]);
});

test('standard resolution delegates to the existing historical resolver', async () => {
  const executor = fakeExecutor();
  const result = await executeKtcMasterDataQuery({
    queryId:'standards.resolve',
    filters:{process_id:2,machine_code:'M1',product_code:'P1',work_date:'2026-12-01'},
    scope,actor,executor,
    dependencies:{resolveStandard:async (...args) => {
      assert.deepEqual(args,[2,'M1','P1','2026-12-01']);
      return {process_id:2,product_code:'P1',machine_code:'M1',resolved_output_per_hour:120,standard_source:'DEFAULT'};
    }}
  });
  assert.equal(result.data.resolved_output_per_hour,120);
});

test('rejects unresolved query context and unsupported IDs', async () => {
  await assert.rejects(executeKtcMasterDataQuery({queryId:'workers.directory',actor,executor:fakeExecutor()}),{code:'QUERY_CONTEXT_REQUIRED'});
  await assert.rejects(executeKtcMasterDataQuery({queryId:'unknown',actor,scope,executor:fakeExecutor()}),{code:'QUERY_NOT_IMPLEMENTED'});
});
