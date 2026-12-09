'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { participantRows } = require('../services/machineProductionEventService');

function fixtureExecutor({ temp = [], approved = [] } = {}) {
  const calls = [];
  class PromiseExecutor {
    query(sql, params) {
      calls.push({ sql, params });
      assert.match(sql, /production_temp_machine_lines[\s\S]*r\.status IN \('pending','need_fix','approved'\)/);
      assert.match(sql, /production_report_machine_lines[\\s\\S]*r\\.status='approved'/);
      assert.deepEqual(params, [701, 701]);

      // Model the row visibility guaranteed by the SQL predicates. The fixture
      // intentionally includes every lifecycle state to catch a missing filter.
      const visibleTemp = temp.filter(row => ['pending', 'need_fix', 'approved'].includes(row.report_status))
        .map(row => ({ ...row, source: 'temp' }));
      const visibleApproved = approved.filter(row => row.report_status === 'approved')
        .map(row => ({ ...row, source: 'approved' }));
      const rows = [...visibleTemp, ...visibleApproved].sort((a, b) =>
        (Number(a.worker_id) - Number(b.worker_id))
        || String(a.source).localeCompare(String(b.source))
        || (Number(a.machine_line_id) - Number(b.machine_line_id)));
      return Promise.resolve([rows]);
    }
  }
  return { executor: new PromiseExecutor(), calls };
}

const row = (source, machine_line_id, report_id, worker_id, report_status) => ({
  source, machine_line_id, report_id, worker_id, report_status,
  process_id: 1, work_date: '2026-12-09', shift: 'A',
  machine_id: 5, machine_code: '5', product_code: 'PX',
  credited_output: 10, participation_time_hours: 2
});

test('participantRows counts active and approved temp reports, but excludes rejected/deleted temp rows', async () => {
  const { executor, calls } = fixtureExecutor({
    temp: [
      row('temp', 1, 101, 11, 'pending'),
      row('temp', 2, 102, 12, 'need_fix'),
      row('temp', 3, 103, 13, 'approved'),
      row('temp', 4, 104, 14, 'rejected'),
      row('temp', 5, 105, 15, 'deleted')
    ],
    approved: [
      row('approved', 6, 106, 16, 'approved'),
      row('approved', 7, 107, 17, 'rejected')
    ]
  });

  const result = await participantRows(executor, 701);
  assert.deepEqual(result.map(item => [item.source, item.report_id, item.worker_id]), [
    ['temp', 101, 11],
    ['temp', 102, 12],
    ['temp', 103, 13],
    ['approved', 106, 16]
  ]);
  assert.equal(calls.length, 1);
});

test('approval source handoff keeps both sources but counts one distinct worker', async () => {
  const { executor } = fixtureExecutor({
    temp: [
      row('temp', 20, 120, 21, 'approved'),
      row('temp', 21, 121, 22, 'pending')
    ],
    approved: [
      row('approved', 30, 1200, 21, 'approved')
    ]
  });

  const result = await participantRows(executor, 701);
  assert.deepEqual(result.map(item => [item.source, item.worker_id]), [
    ['approved', 21],
    ['temp', 21],
    ['temp', 22]
  ]);
  assert.equal(result.filter(item => Number(item.worker_id) === 21).length, 2,
    'the same approved worker can be present in both source tables');
  assert.equal(new Set(result.map(item => Number(item.worker_id))).size, 2,
    'participant capacity counts distinct worker IDs, not source rows');
});

test('multiple machine lines for one worker remain visible while participant identity is distinct', async () => {
  const { executor } = fixtureExecutor({
    temp: [
      row('temp', 40, 140, 31, 'pending'),
      row('temp', 41, 140, 31, 'pending'),
      row('temp', 42, 141, 32, 'need_fix')
    ]
  });

  const result = await participantRows(executor, 701);
  assert.deepEqual(result.map(item => item.machine_line_id), [40, 41, 42]);
  assert.deepEqual([...new Set(result.map(item => Number(item.worker_id)))], [31, 32]);
});


// Exercise linkParticipants through the production service with a transaction-only
// fake driver. No database connection is opened by this test.
function linkServiceFixture(reportStatus) {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const servicePath = path.resolve(__dirname, '../services/machineProductionEventService.js');
  const source = fs.readFileSync(servicePath, 'utf8');
  const state = { reportStatus, linkWrites: 0, commits: 0, rollbacks: 0, auditCalls: 0 };
  const event = {
    id: 701, process_id: 1, machine_id: 5, machine_code: '5', product_code: 'PX',
    work_date: '2026-12-09', shift: 'A', status: 'pending', physical_ng_quantity: 0,
    process_code: 'GC', process_name: 'Gia công'
  };
  class PromiseConnection {
    async beginTransaction() {}
    async commit() { state.commits += 1; }
    async rollback() { state.rollbacks += 1; }
    release() {}
    async query(sql) {
      if (/FROM machine_production_events e JOIN processes p/.test(sql)) return [[{ ...event }], []];
      if (/SELECT ml.id, ml.machine_event_id, ml.machine_id/.test(sql)) return [[{
        id: 20, machine_event_id: null, machine_id: 5, machine_code: '5', product_code: 'PX',
        report_id: 99, worker_id: 11, process_id: 1, work_date: '2026-12-09',
        shift: 'A', status: state.reportStatus
      }], []];
      if (/UPDATE production_temp_machine_lines SET machine_event_id/.test(sql)) {
        state.linkWrites += 1;
        return [{ affectedRows: 1 }, []];
      }
      if (/UNION ALL/.test(sql)) return [[{
        source: 'temp', machine_line_id: 20, report_id: 99, worker_id: 11,
        report_status: state.reportStatus, process_id: 1, work_date: '2026-12-09',
        shift: 'A', machine_id: 5, machine_code: '5', product_code: 'PX'
      }], []];
      if (/FROM machines WHERE id=/.test(sql)) return [[{
        machine_code: '5', max_workers_per_machine: 4, is_automatic: 1, output_basis: 'MACHINE'
      }], []];
      if (/FROM machine_production_event_defects/.test(sql)) return [[], []];
      throw new Error('Unexpected SQL in link fixture: ' + sql);
    }
  }
  const db = {
    promise() {
      return {
        getConnection: async () => new PromiseConnection(),
        query: async (sql, params) => new PromiseConnection().query(sql, params)
      };
    }
  };
  const fakeRequire = request => {
    if (request === '../config/db') return db;
    if (request === './auditService') return {
      logActivity: async () => { state.auditCalls += 1; }
    };
    if (request === './processAuthorizationService') return {
      assertProcessScope: async () => true
    };
    return require(require.resolve(request, { paths: [path.dirname(servicePath)] }));
  };
  const moduleObj = { exports: {} };
  const wrapper = vm.runInNewContext('(function(require,module,exports) {\n' + source + '\n})',
    { console, setImmediate, setTimeout, clearTimeout }, { filename: servicePath });
  wrapper(fakeRequire, moduleObj, moduleObj.exports);
  return { service: moduleObj.exports, state };
}

for (const status of ['pending', 'need_fix']) {
  test(`linkParticipants accepts active ${status} report lines`, async () => {
    const { service, state } = linkServiceFixture(status);
    const result = await service.linkParticipants({
      id: 701, actor: { id: 3, role: 'manager' }, tempMachineLineIds: [20]
    });
    assert.equal(state.linkWrites, 1);
    assert.equal(state.commits, 1);
    assert.equal(state.rollbacks, 0);
    assert.equal(state.auditCalls, 1);
    assert.equal(result.participants.length, 1);
    assert.equal(Number(result.participants[0].worker_id), 11);
  });
}

for (const status of ['approved', 'rejected', 'deleted']) {
  test(`linkParticipants rejects inactive ${status} report lines and rolls back without writes`, async () => {
    const { service, state } = linkServiceFixture(status);
    await assert.rejects(
      service.linkParticipants({
        id: 701, actor: { id: 3, role: 'manager' }, tempMachineLineIds: [20]
      }),
      error => error.code === 'MACHINE_LINE_REPORT_STATUS_INVALID' && error.status === 409
    );
    assert.equal(state.linkWrites, 0);
    assert.equal(state.commits, 0);
    assert.equal(state.rollbacks, 1);
    assert.equal(state.auditCalls, 0);
  });
}
