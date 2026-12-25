'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// The models import the real DB pool, which keeps `node --test` alive forever. Every query in this file goes
// through an explicit fake executor, so load the models with an inert db module.
const Module = require('node:module');
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (/utils\/dailyHoursLimit$/.test(request)) return { ...originalLoad.call(this, request, parent, isMain), DAILY_HOURS_ENFORCEMENT_ENABLED: true };
  if (/(^|\/)config\/db$/.test(request)) {
    const inert = () => { throw new Error('real database must not be used in this test'); };
    return { promise: inert, query: inert, getConnection: inert, execute: inert };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const createModel = require('../models/productionTempCreateModel');
const submissionService = require('../services/productionTempSubmissionService');
const updateModel = require('../models/productionTempUpdateModel');
Module._load = originalLoad;

function callbackExecutor(handler) {
  const statements = [];
  return {
    statements,
    query(sql, params, cb) {
      statements.push({ sql: String(sql), params });
      try { cb(null, handler(String(sql), params || [])); }
      catch (error) { cb(error); }
    },
  };
}

const gcAwareHoursQuery = /FROM production_reports pr JOIN processes p/i;

test('create daily cap counts worker actual hours and locks the worker row', async () => {
  const executor = callbackExecutor((sql) => {
    if (/FROM workers/.test(sql)) return [{ id: 17 }];
    if (/FROM processes/.test(sql)) return [{ process_code: 'CUT' }];
    if (gcAwareHoursQuery.test(sql)) return [{ counted_hours: 10 }];
    return [];
  });
  await assert.rejects(
    createModel._enforceDailyHoursLocked(executor, {
      worker_id: 17, process_id: 1, work_date: '2026-10-14',
      actual_time: 3, deduction_time: 0.5, total_time: 3.5,
    }),
    (error) => error.code === 'DAILY_WORKING_HOURS_LIMIT_EXCEEDED'
      && error.details?.projected_hours === 13
      && error.details?.counted_field === 'worker_group_net_or_actual_time',
  );
  assert.ok(executor.statements.some(({ sql }) => /FROM workers[\s\S]*FOR UPDATE/i.test(sql)));
  assert.ok(executor.statements.some(({ sql }) => /gc_worker_report_groups/.test(sql)));
  assert.ok(!executor.statements.some(({ sql }) => /SUM\(total_time\)/i.test(sql)));
});

test('create daily cap excludes deduction time when actual work is exactly 12 hours', async () => {
  const executor = callbackExecutor((sql) => {
    if (/FROM workers/.test(sql)) return [{ id: 17 }];
    if (/FROM processes/.test(sql)) return [{ process_code: 'CUT' }];
    if (gcAwareHoursQuery.test(sql)) return [{ counted_hours: 10 }];
    return [];
  });
  await assert.doesNotReject(() => createModel._enforceDailyHoursLocked(executor, {
    worker_id: 17, process_id: 1, work_date: '2026-10-14',
    actual_time: 2, deduction_time: 1.5, total_time: 3.5,
  }));
});

test('GC preflight counts explicit worker net, not machine line duration', async () => {
  const executor = callbackExecutor((sql) => {
    if (/FROM processes/.test(sql)) return [{ process_code: 'GC' }];
    if (gcAwareHoursQuery.test(sql)) return [{ counted_hours: 10 }];
    return [];
  });
  await assert.rejects(
    submissionService.enforceDailyWorkerHours({
      worker_id: 17, process_id: 2, process_code: 'GC', work_date: '2026-10-14',
      actual_time: 0, worker_total_hours:5, worker_deduction_hours:1, machine_lines: [],
    }, executor, [{ machine_code: '5', actual_time_hours: 3 }, { machine_code: '6', actual_time_hours: 4 }]),
    (error) => error.code === 'DAILY_WORKING_HOURS_LIMIT_EXCEEDED'
      && error.details?.projected_hours === 14,
  );
});

test('existing GC reports use independent group worker hours', async () => {
  const executor = callbackExecutor((sql) => {
    if (/FROM processes/.test(sql)) return [{ process_code: 'GC' }];
    if (gcAwareHoursQuery.test(sql)) return [{ counted_hours: 9 }];
    return [];
  });
  await assert.rejects(
    submissionService.enforceDailyWorkerHours({
      worker_id: 17, process_id: 2, process_code: 'GC', work_date: '2026-10-14', actual_time: 0, worker_total_hours:5, worker_deduction_hours:1,
    }, executor, [{ actual_time_hours: 4 }]),
    (error) => error.code === 'DAILY_WORKING_HOURS_LIMIT_EXCEEDED'
      && error.details?.projected_hours === 13,
  );
  assert.ok(executor.statements.some(({ sql }) => /g\.worker_total_hours-g\.worker_deduction_hours/i.test(sql)));
});

test('edit daily-hours guard excludes the report being edited and counts GC worker attendance', async () => {
  const executor = callbackExecutor((sql) => {
    if (/FROM production_reports pr JOIN processes p/i.test(sql)) return [{ counted_hours: 10 }];
    return [];
  });
  await assert.rejects(
    updateModel._checkDailyHours(executor, {
      workerId: 17, workDate: '2026-10-14', incomingActualHours: 0,
      incomingMachineLines: [{ actual_time_hours: 20 }], incomingWorkerTotalHours:4, incomingWorkerDeductionHours:1, isGc: true, excludeTempReportId: 44,
    }),
    (error) => error.code === 'DAILY_WORKING_HOURS_LIMIT_EXCEEDED'
      && error.details?.projected_hours === 13
      && error.details?.counted_field === 'worker_group_net_or_actual_time',
  );
  assert.ok(executor.statements.some(({ sql, params }) =>
    /gc_worker_report_groups/.test(sql) && /pr\.id <> \?/i.test(sql) && params.includes(44)));
});
