'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyReport, monthList, auditMachineDeductions } = require('../scripts/auditHistoricalMachineHoursRemote.cjs');

test('historical audit month range includes the current month at the exclusive cutoff', () => {
  assert.deepEqual(monthList('2026-10', '2026-12-08'), ['2026-10', '2026-11', '2026-12']);
});

test('historical audit rejects malformed month inputs', () => {
  assert.throws(() => monthList('2026-00', '2026-12-08'), /month must be 01-12/);
  assert.throws(() => monthList('2026/01', '2026-12-08'), /YYYY-MM/);
});

test('machine report without machine lines is review-only and never inferred from worker time', () => {
  const result = classifyReport({
    id: 1,
    operation_mode: 'MACHINE',
    total_time: 8,
    actual_time: 7,
    deduction_time: 1,
    machineLines: []
  });
  assert.equal(result.action, 'REVIEW');
  assert.equal(result.reason, 'MACHINE_REPORT_WITHOUT_MACHINE_LINES');
});

test('missing machine-line time is not inferred from worker time', () => {
  const result = classifyReport({
    id: 2,
    operation_mode: 'MACHINE',
    total_time: 8,
    deduction_time: 1,
    machineLines: [{ id: 10, machine_code: 'GC01', machine_time_hours: 0 }]
  });
  assert.equal(result.action, 'REVIEW');
  assert.equal(result.reason, 'MISSING_MACHINE_TIME_CANNOT_BE_INFERRED_FROM_WORKER_TIME');
});

test('shared event deduction is not double-counted and is flagged for review', () => {
  const result = auditMachineDeductions({
    deduction_time: 1,
    machineLines: [
      { id: 1, machine_event_id: 100, deduction_time_hours: 1 },
      { id: 2, machine_event_id: 100, deduction_time_hours: 1 }
    ]
  });
  assert.equal(result.machine_deduction_hours, 1);
  assert.equal(result.duplicate_event_links, 1);
  assert.equal(result.status, 'REVIEW');
  assert.equal(result.reason, 'SHARED_EVENT_DEDUCTION_DUPLICATE_RISK');
});
