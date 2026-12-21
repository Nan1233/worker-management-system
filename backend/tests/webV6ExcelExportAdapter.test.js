'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const adapterPath = require.resolve('../services/webV6ExcelExportAdapter');

function fixture(t, { load, build } = {}) {
  const original = Module._load;
  const calls = [];
  Module._load = function(request, parent, ...rest) {
    if (parent?.filename === adapterPath) {
      if (request === '../controllers/companyExcelDataController') return {
        _buildCompanyData: async (...args) => {
          calls.push(['load', ...args]);
          return load(...args);
        }
      };
      if (request === '../../desktop/electron/excelExportContractPatch.v6.cjs') return {
        buildWorkerSplit: async args => {
          calls.push(['build', args]);
          return build(args);
        }
      };
    }
    return original.call(this, request, parent, ...rest);
  };
  delete require.cache[adapterPath];
  t.after(() => { Module._load = original; delete require.cache[adapterPath]; });
  return { ...require(adapterPath), calls };
}
const actor = { id: 42, role: 'manager' };
const options = { yearMonth: '2026-12', actor, processCode: 'GC',
  templateProvider: { async read() { throw new Error('template unavailable'); } } };
function payload(code = 'GC') {
  return { dataSource: 'tidb.production_reports.approved', partialProcessData: true,
    selectedProcessCodes: [code], processes: { [code]: { reports: [{
      id: 1, dataSource: 'production_reports', isApprovedDatabaseRecord: true,
      standard_output: 123, training_factor: 0, historical_timestamp: null,
      submitted_at: '2026-12-01T08:00:00Z'
    }] } } };
}
function result(code) {
  return { mode: 'PROCESS_WORKBOOKS', expectedFileCount: 1, summary: null,
    processes: [{ processCode: code, buffer: Buffer.from('fixture') }] };
}
test('missing actor fails before loading data', async t => {
  const f = fixture(t);
  await assert.rejects(f.buildWebV6Workbook({ ...options, actor: null }), /actor/);
  assert.equal(f.calls.length, 0);
});
test('scope denial propagates without invoking builder', async t => {
  const denied = Object.assign(new Error('scope denied'), { statusCode: 403 });
  const f = fixture(t, { load: async () => { throw denied; } });
  await assert.rejects(f.buildWebV6Workbook(options), e => e === denied);
  assert.deepEqual(f.calls, [['load', options.yearMonth, actor, ['GC']]]);
});
test('rejects nonapproved source and mismatched process payload', async t => {
  let data = { ...payload(), dataSource: 'pending' };
  const f = fixture(t, { load: async () => data });
  await assert.rejects(f.buildWebV6Workbook(options), /Invalid scoped approved/);
  data = payload('MAI');
  await assert.rejects(f.buildWebV6Workbook(options), /Invalid scoped approved/);
  assert.equal(f.calls.filter(c => c[0] === 'build').length, 0);
});
test('forwards exact approved snapshot and provider for each process', async t => {
  let expected;
  const f = fixture(t, {
    load: async (month, user, [code]) => {
      assert.equal(user, actor);
      expected = payload(code);
      return expected;
    },
    build: async args => {
      assert.equal(args.payload, expected);
      assert.deepEqual(args.payload, payload(args.payload.selectedProcessCodes[0]));
      assert.equal(args.templateProvider, options.templateProvider);
      assert.equal(args.date, '2026-12-01');
      return result(args.payload.selectedProcessCodes[0]);
    }
  });
  for (const code of ['CAN','EP','XLBV','GC','MAI','DO','K1','K2','SX3','CVK']) {
    assert.equal((await f.buildWebV6Workbook({ ...options, processCode: code })).processCode, code);
  }
});
test('wrong workbook identity and builder errors fail closed', async t => {
  let fail = false;
  const f = fixture(t, { load: async () => payload(), build: async args => {
    if (fail) await args.templateProvider.read('Workbook1.xlsx');
    return result('MAI');
  } });
  await assert.rejects(f.buildWebV6Workbook(options), /Invalid V6 workbook/);
  fail = true;
  await assert.rejects(f.buildWebV6Workbook(options), /template unavailable/);
  assert.equal(f.calls.filter(c => c[0] === 'build').length, 2);
});
