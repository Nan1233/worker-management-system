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
    eventLines: [{ id: 77, machine_time_hours: 8, physical_deduction_hours: 1 }],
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
  assert.equal(result.grossHours, null);
  assert.equal(result.deductionHours, null);
  assert.equal(result.netHours, null);
});

test('remote GC oracle keeps missing physical deduction unknown, including shared links',()=>{
 const report={operation_mode:'MACHINE',eventLines:[{id:70,machine_time_hours:16,physical_deduction_hours:null}],machineLines:[{machine_event_id:70,machine_time_hours:4,deduction_time_hours:2},{machine_event_id:70,machine_time_hours:6,deduction_time_hours:2}]};
 const x=expectedAccounting(report);
 assert.deepEqual([x.grossHours,x.deductionHours,x.netHours],[16,null,null]);
});
test('remote GC oracle counts a shared event once across two worker reports with a common context',()=>{
 const event={id:71,machine_time_hours:20,physical_deduction_hours:1};
 const ctx={seenEvents:new Set(),seenDeductionKeys:new Set()};
 const report=hour=>({operation_mode:'MACHINE',eventLines:[event],machineLines:[{machine_event_id:71,machine_time_hours:hour}]});
 const a=expectedAccounting(report(3),ctx),b=expectedAccounting(report(7),ctx);
 assert.deepEqual([a.grossHours,a.deductionHours,a.netHours],[20,1,19]);
 assert.deepEqual([b.grossHours,b.deductionHours,b.netHours],[0,0,0]);
});

test('remote oracle detects per-event invalid deduction even when aggregate looks valid',()=>{
 const actual=expectedAccounting({operation_mode:'MACHINE',machineLines:[{machine_event_id:1},{machine_event_id:2}],eventLines:[{id:1,machine_time_hours:2,physical_deduction_hours:3},{id:2,machine_time_hours:10,physical_deduction_hours:0}]});
 assert.equal(actual.grossHours,12);
 assert.equal(actual.deductionHours,3);
 assert.equal(actual.netHours,null);
});
