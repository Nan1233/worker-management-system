'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { buildGiaCongMachineAccounting } = require('../services/giaCongMachineAccounting');
const { calculateEventPhysical } = require('../services/machineProductionEventService');

test('one GC physical run shared by two workers retains one physical total and separate credits', () => {
  const physical = calculateEventPhysical({
    physicalOkQuantity: 190, defects: [{ defect_code: 'BAVIA', quantity: 10 }],
    machineTimeHours: 8, standardOutput: 25
  });
  assert.equal(physical.physicalOkQuantity, 190);
  assert.equal(physical.physicalNgQuantity, 10);
  assert.equal(physical.physicalCountedOutput, 200);
  const workerLines = [
    { id: 11, machine_event_id: 701, machine_time_hours: 5, counted_output: 130 },
    { id: 12, machine_event_id: 701, machine_time_hours: 3, counted_output: 70 }
  ];
  const accounting = buildGiaCongMachineAccounting(
    { operation_mode: 'MACHINE', machineLines: workerLines },
    new Map([[701, { id: 701, machine_time_hours: 8 }]])
  );
  assert.equal(accounting.grossHours, 8);
  assert.deepEqual(workerLines.map(line => line.counted_output), [130, 70]);
  assert.equal(workerLines.reduce((total, line) => total + line.counted_output, 0), 200);
});

test('one GC worker operating several physical machines counts each event once', () => {
  const report = { operation_mode: 'MACHINE', machineLines: [
    { id: 21, machine_event_id: 801, machine_time_hours: 4, counted_output: 90 },
    { id: 22, machine_event_id: 802, machine_time_hours: 3, counted_output: 110 },
    { id: 23, machine_event_id: 801, machine_time_hours: 4, counted_output: 0 }
  ] };
  const result = buildGiaCongMachineAccounting(report, new Map([
    [801, { id: 801, machine_time_hours: 4, physical_deduction_hours: 0 }],
    [802, { id: 802, machine_time_hours: 3, physical_deduction_hours: 0 }]
  ]));
  assert.equal(result.grossHours, 7);
  assert.equal(result.netHours, 7);
  assert.equal(report.machineLines[0].counted_output, 90);
  assert.equal(report.machineLines[1].counted_output, 110);
});

// VM isolates the real service's lazy DB imports without touching any other
// test process or opening a production/TiDB connection.
function serviceFixture({ tempLineEventId = null, participantWorkers = [11], runProducts = [], lineSnapshots = [0], reportSnapshot = 1 } = {}) {
  const servicePath = path.resolve(__dirname, '../services/machineProductionEventService.js');
  const source = fs.readFileSync(servicePath, 'utf8');
  const state = {
    event: {
      id: 701, process_id: 1, machine_id: 5, machine_code: '5', product_code: 'PX',
      work_date: '2026-11-12', shift: 'A', status: 'pending', physical_ng_quantity: 0
    },
    tempLineEventId,
    existingEventIds: [],
    sql: [],
    transitions: 0,
    commits: 0,
    rollbacks: 0,
    auditCalls: 0,
    locked: false,
    waiters: [],
    participantWorkers,
    runs: new Map(),
    lines: new Map(runProducts.map((product, index) => [index + 30, { product, eventId: null }]))
  };
  async function acquire() {
    if (state.locked) await new Promise(resolve => state.waiters.push(resolve));
    state.locked = true;
  }
  function unlock() {
    if (!state.locked) return;
    state.locked = false;
    const next = state.waiters.shift();
    if (next) next();
  }
  class PromiseConnection {
    async beginTransaction() {}
    async commit() { state.commits++; unlock(); }
    async rollback() { state.rollbacks++; unlock(); }
    release() {}
    async query(sql, params = []) {
      state.sql.push(sql);
      if (/SELECT id, process_code, process_name FROM processes/.test(sql)) return [[{ id: 1, process_code: 'GC' }]];
      if (/COALESCE\(max_workers_per_machine/.test(sql)) return [[{ id: 5, machine_code: '5', max_workers_per_machine: 2 }]];
      if (/INSERT INTO machine_production_events/.test(sql)) {
        const id = 800 + state.runs.size;
        state.runs.set(id, { ...state.event, id, product_code: params[3], exclude_kqd_from_tt_snapshot: params[16] });
        return [{ insertId: id }];
      }
      if (/SELECT id FROM machines WHERE id=\? FOR UPDATE/.test(sql)) return [[{ id: 5 }]];
      if (/SELECT id FROM machine_production_events\s+WHERE process_id=/.test(sql)) {
        return [[...state.existingEventIds.map(id => ({ id })), ...[...state.runs.values()].filter(run => run.product_code === params[4])]];
      }
      if (/FROM machine_production_events e JOIN processes p/.test(sql)) {
        if (/FOR UPDATE/.test(sql)) await acquire();
        return [[{ ...(state.runs.get(params[0]) || state.event), process_code: 'GC' }]];
      }
      if (/SELECT ml.id, ml.machine_event_id, ml.machine_id/.test(sql)) {
        const run = state.lines.get(params[0]);
        return [[{
          id: run ? params[0] : 20, machine_event_id: run ? run.eventId : state.tempLineEventId,
          machine_id: 5, machine_code: '5', product_code: run?.product || 'PX',
          exclude_kqd_from_tt: lineSnapshots[run ? params[0]-30 : 0], exclude_kqd_from_tt_snapshot: reportSnapshot,
          report_id: 99, worker_id: 11, process_id: 1,
          work_date: '2026-11-12', shift: 'A', status: 'pending'
        }]];
      }
      if (/UNION ALL/.test(sql)) return [state.participantWorkers.map((worker_id, index) => ({ worker_id, machine_line_id: 20 + index }))];
      if (/FROM machines WHERE id=/.test(sql)) {
        return [[{ machine_code: '5', max_workers_per_machine: 2, is_automatic: 1, output_basis: 'MACHINE' }]];
      }
      if (/FROM machine_production_event_defects/.test(sql)) return [[]];
      if (/UPDATE production_temp_machine_lines SET machine_event_id/.test(sql)) {
        const run = state.lines.get(params[1]);
        if (run) run.eventId = params[0];
        else state.tempLineEventId = 701;
        return [{ affectedRows: 1 }];
      }
      if (/UPDATE machine_production_events SET status='approved'/.test(sql)) {
        if (state.event.status !== 'pending') return [{ affectedRows: 0 }];
        state.transitions++;
        state.event.status = 'approved';
        return [{ affectedRows: 1 }];
      }
      throw new Error('Unexpected SQL: ' + sql);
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
    if (request === './standardResolutionService') return {
      createStandardResolver: () => ({ resolveStandard: async ({ productCode }) => ({
        productCode, standardOutput: 100, source: 'DEFAULT', excludeKqdFromTt: 0
      }) })
    };
    if (request === './auditService') return {
      logActivity: async () => { state.auditCalls++; }
    };
    if (request === './processAuthorizationService') return {
      assertProcessScope: async () => true
    };
    return require(require.resolve(request, { paths: [path.dirname(servicePath)] }));
  };
  const moduleObj = { exports: {} };
  const wrapper = vm.runInNewContext('(function (require, module, exports) {\n' + source + '\n})', {
    console, setImmediate, setTimeout, clearTimeout
  }, { filename: servicePath });
  wrapper(fakeRequire, moduleObj, moduleObj.exports);
  return { service: moduleObj.exports, state };
}

test('a machine line already linked to a different event cannot be reassigned', async () => {
  const { service, state } = serviceFixture({ tempLineEventId: 999 });
  await assert.rejects(
    service.linkParticipants({ id: 701, actor: { id: 3, role: 'manager' }, tempMachineLineIds: [20] }),
    error => error.code === 'MACHINE_LINE_ALREADY_LINKED' && error.status === 409
  );
  assert.equal(state.tempLineEventId, 999);
  assert.equal(state.commits, 0);
  assert.equal(state.rollbacks, 1);
  assert.equal(state.auditCalls, 0);
});

test('GC physical event rejects linking a second worker to the same machine', async () => {
  const { service, state } = serviceFixture({ participantWorkers: [11, 12, 13] });
  await assert.rejects(
    service.linkParticipants({ id: 701, actor: { id: 3, role: 'manager' }, tempMachineLineIds: [20] }),
    error => error.code === 'MACHINE_WORKER_LIMIT_EXCEEDED' && error.status === 422
  );
  assert.equal(state.commits, 0);
  assert.equal(state.rollbacks, 1);
});

test('two concurrent approvals of the same event yield exactly one transition', async () => {
  const { service, state } = serviceFixture();
  const actor = { id: 3, role: 'manager' };
  const results = await Promise.allSettled([
    service.approveEvent({ id: 701, actor }),
    service.approveEvent({ id: 701, actor })
  ]);
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  const failure = results.find(item => item.status === 'rejected');
  assert.equal(failure.reason.code, 'MACHINE_EVENT_ALREADY_REVIEWED');
  assert.equal(state.transitions, 1);
  assert.equal(state.auditCalls, 1);
  assert.equal(state.commits, 1);
  assert.equal(state.rollbacks, 1);
});

test('GC X → Y → X creates three events while retrying the same pending line reuses its event', async () => {
  const products = ['PX', 'PY', 'PX'];
  const { service, state } = serviceFixture({ runProducts: products, lineSnapshots: [0,1,0] });
  const actor = { id: 3, role: 'manager' };
  const create = (index) => service.createEvent({ actor, data: {
    process_id: 1, machine_id: 5, machine_code: '5', product_code: products[index],
    work_date: '2026-11-12', shift: 'A', physical_ok_quantity: 100,
    machine_time_hours: 2, temp_machine_line_ids: [index + 30]
  } });
  const first = await create(0);
  const second = await create(1);
  const third = await create(2);
  const retry = await create(2);
  assert.equal(new Set([first.id, second.id, third.id]).size, 3);
  assert.equal(retry.id, third.id);
  assert.equal(state.runs.size, 3);
  assert.deepEqual([first,second,third,retry].map(e=>e.exclude_kqd_from_tt_snapshot),[0,1,0,0]);
  assert.equal(state.auditCalls, 3);
});

test('duplicate machine/product/date/shift event is rejected under machine lock', async () => {
  const { service, state } = serviceFixture();
  state.existingEventIds = [700];
  await assert.rejects(
    service.assertUniquePhysicalEvent({
      constructor: { name: 'PromiseConnection' },
      query: async sql => {
        state.sql.push(sql);
        if (/FROM machines WHERE/.test(sql)) return [[{ id: 5 }]];
        if (/FROM machine_production_events/.test(sql)) return [[{ id: 700 }]];
        throw new Error('Unexpected SQL');
      }
    }, {
      processId: 1, machineId: 5, productCode: 'PX',
      workDate: '2026-11-12', shift: 'A'
    }),
    error => error.code === 'MACHINE_EVENT_ALREADY_EXISTS' && error.status === 409
  );
  assert.match(state.sql[0], /FROM machines WHERE id=\? FOR UPDATE/);
  assert.match(state.sql[1], /FROM machine_production_events[\s\S]*FOR UPDATE/);
});

test('event edit preserves identity and checks a new identity before changing dimensions', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../services/machineProductionEventService.js'), 'utf8');
  assert.match(source, /if \(dimensionsChanged\) await assertUniquePhysicalEvent/);
  assert.match(source, /excludeEventId: before\.id/);
  assert.match(source, /await assertUniquePhysicalEvent\(connection, \{ processId: ctx\.process\.id/);
});

// Load the pure Excel hydration helpers without importing the live TiDB pool.
// Requiring the full export service normally leaves a connection-pool handle
// alive, which previously made node --test wait until CI job timeout.
function loadExcelHydrationHelpers() {
  const servicePath = path.resolve(__dirname, '../services/bulkCompanyExcelDataService.js');
  const source = fs.readFileSync(servicePath, 'utf8');
  const moduleObj = { exports: {} };
  const fakeRequire = request => {
    if (request === '../config/db') return { promise: () => ({ query: async () => [[]] }) };
    if (request === './processAuthorizationService') return { getActorProcessScope: async () => ({ type: 'ALL' }) };
    if (request === './excelExportGuards') return { assertReportVolume: async () => {}, chunkArray: items => [items] };
    if (request === './schemaCompatibilityService') return { hasColumn: async () => true };
    if (request === './trainingSnapshotService') return { assertTrainingSnapshotAvailable: async () => {} };
    if (request === './giaCongMachineAccounting') return { buildGiaCongMachineAccounting };
    if (request === '../domain/gcWorkerDefectResolver.cjs') return { resolveReportDefects: () => [] };
    throw new Error('Unexpected export service import: ' + request);
  };
  const wrapper = vm.runInNewContext('(function(require,module,exports) {\n' + source + '\n})', { console }, { filename: servicePath });
  wrapper(fakeRequire, moduleObj, moduleObj.exports);
  return moduleObj.exports._test;
}

test('GC Excel does not repeat physical NG across shared workers', () => {
  const { groupMachineDefects, hydrateMachineLineDefects } =
    loadExcelHydrationHelpers();
  // The SQL event-defect JOIN returns each physical defect once per participant.
  const rows = [
    { id: 501, machine_event_id: 701, defect_code: 'BAVIA', quantity: 8, responsible_worker_id: 11 },
    { id: 501, machine_event_id: 701, defect_code: 'BAVIA', quantity: 8, responsible_worker_id: 11 },
    { id: 502, machine_event_id: 701, defect_code: 'KQD', quantity: 2, responsible_worker_id: 12 },
    { id: 502, machine_event_id: 701, defect_code: 'KQD', quantity: 2, responsible_worker_id: 12 }
  ];
  const physical = groupMachineDefects(rows, 'machine_event_id');
  assert.equal(physical.get(701).length, 2);
  assert.equal(physical.get(701).reduce((total, row) => total + row.quantity, 0), 10);

  const line = { id: 91, machine_event_id: 701, defects_json: null, ng_quantity: 8 };
  const first = hydrateMachineLineDefects([line], new Map(), physical, 11)[0];
  const second = hydrateMachineLineDefects([{ ...line, id: 92, ng_quantity: 2 }], new Map(), physical, 12)[0];
  assert.deepEqual(Array.from(first.defects, item => item.quantity), [8]);
  assert.deepEqual(Array.from(second.defects, item => item.quantity), [2]);
  assert.equal(first.ng_quantity, 8);
  assert.equal(second.ng_quantity, 2);
  assert.equal(first.defects.length + second.defects.length, 2);
});

test('GC Excel keeps saved worker defect details as authoritative', () => {
  const { groupMachineDefects, hydrateMachineLineDefects } =
    loadExcelHydrationHelpers();
  const eventDetails = groupMachineDefects([
    { id: 503, machine_event_id: 701, defect_code: 'BAVIA', quantity: 8, responsible_worker_id: 11 }
  ], 'machine_event_id');
  const persisted = new Map([[91, [
    { id: 99, defect_code: 'BAVIA', quantity: 3 }
  ]]]);
  const line = hydrateMachineLineDefects(
    [{ id: 91, machine_event_id: 701, defects_json: null, ng_quantity: 3 }],
    persisted, eventDetails, 11
  )[0];
  assert.equal(line.defects[0].quantity, 3);
  assert.equal(line.ng_quantity, 3);
});

test('an unlinked GC run does not inherit an earlier approved event for the same product', async () => {
  const { service } = serviceFixture();
  const earlierRun = {
    id: 701, process_id: 1, machine_id: 5, machine_code: '5', product_code: 'PX',
    work_date: '2026-11-12', shift: 'A', status: 'approved', has_participants: 1
  };
  const line = { id: 30, machine_id: 5, machine_code: '5', product_code: 'PX' };
  const executor = { query(sql) { if (/SELECT process_code FROM processes/.test(sql)) return [{process_code:'GC'}]; if (/FROM machines WHERE/.test(sql)) return [{machine_code:'5',max_workers_per_machine:2}]; return []; } };
  await assert.rejects(service.assertApprovedEventForTempLine(executor, {
    report: { id: 99, process_id: 1, work_date: earlierRun.work_date, shift: 'A' },
    line,
    context: { processCode: 'GC', candidateRows: [earlierRun], machineByCode: new Map([['5',{max_workers_per_machine:2}]]) }
  }), { code: 'MACHINE_EVENT_REQUIRED' });
  assert.equal(line.machine_event_id, undefined);
});

test('event creation rejects missing line snapshot and rolls back before insert', async()=>{
 const {service,state}=serviceFixture({runProducts:['PX'],lineSnapshots:[null],reportSnapshot:1});
 await assert.rejects(service.createEvent({actor:{id:3,role:'manager'},data:{process_id:1,machine_id:5,machine_code:'5',product_code:'PX',work_date:'2026-11-12',shift:'A',physical_ok_quantity:100,machine_time_hours:2,temp_machine_line_ids:[30]}}),{code:'MACHINE_EVENT_SNAPSHOT_INVALID'});
 assert.equal(state.rollbacks,1);assert.equal(state.commits,0);assert.equal(state.runs.size,0);assert.equal(state.auditCalls,0);
});
