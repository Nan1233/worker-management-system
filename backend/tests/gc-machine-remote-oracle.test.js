'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { expectedAccounting } = require('../../scripts/gcMachineTimeRemoteSmoke.cjs');

test('remote oracle applies explicit legacy machine deduction fields to one MACHINE line', () => {
  const result = expectedAccounting({
    operation_mode: 'MACHINE',
    machineDeductionTime: 1.25,
    machineDeductions: [{ hours: 0.75 }],
    machineLines: [{
      id: 1,
      machine_time_hours: 8,
      deduction_time_hours: 0,
      adjustment_minutes: 0,
      deductions_json: '[]'
    }]
  });

  assert.deepEqual(result, {
    source: 'MACHINE_LINE',
    grossHours: 8,
    deductionHours: 1.25,
    netHours: 6.75
  });
});

test('remote oracle never uses Worker report deductions as machine deductions', () => {
  const result = expectedAccounting({
    operation_mode: 'MACHINE',
    deduction_time: 2,
    deductions: [{ hours: 2 }],
    machineLines: [{
      id: 2,
      machine_time_hours: 8,
      deduction_time_hours: 0,
      deductions_json: '[]'
    }]
  });

  assert.equal(result.deductionHours, 0);
  assert.equal(result.netHours, 8);
});

test('remote oracle disables report-level legacy fallback for multiple machine lines', () => {
  const result = expectedAccounting({
    operation_mode: 'MACHINE',
    machineDeductionTime: 2,
    machineDeductions: [{ hours: 2 }],
    machineLines: [
      { id: 3, machine_time_hours: 4, deductions_json: '[]' },
      { id: 4, machine_time_hours: 4, deductions_json: '[]' }
    ]
  });

  assert.equal(result.grossHours, 8);
  assert.equal(result.deductionHours, 0);
  assert.equal(result.netHours, 8);
});

test('remote oracle counts a shared event and its deduction only once', () => {
  const result = expectedAccounting({
    operation_mode: 'MACHINE',
    eventLines: [{ id: 77, machine_time_hours: 8 }],
    machineLines: [
      { id: 5, machine_event_id: 77, machine_time_hours: 3, deduction_time_hours: 1, deductions_json: '[]' },
      { id: 6, machine_event_id: 77, machine_time_hours: 2, deduction_time_hours: 1, deductions_json: '[]' }
    ]
  });

  assert.equal(result.grossHours, 8);
  assert.equal(result.deductionHours, 1);
  assert.equal(result.netHours, 7);
});

test('remote oracle does not fall back to worker participation hours for a missing event', () => {
  const result = expectedAccounting({
    operation_mode: 'MACHINE',
    machineLines: [{
      id: 7,
      machine_event_id: 999,
      machine_time_hours: 8,
      deduction_time_hours: 0,
      deductions_json: '[]'
    }]
  });

  assert.equal(result.source, 'MACHINE_EVENT_MISSING');
  assert.equal(result.grossHours, 0);
  assert.equal(result.netHours, 0);
});
