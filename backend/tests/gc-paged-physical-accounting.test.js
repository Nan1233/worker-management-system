'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGiaCongMachineAccounting } = require('../services/giaCongMachineAccounting');

for (const hours of [8, null]) {
  test('shared event across two pages, physical hours=' + hours, () => {
    const events = new Map([[42, { machine_time_hours: hours, physical_deduction_hours: 1 }]]);
    const reports = [1, 2].map(id => ({
      id, worker_id: id, operation_mode: 'MACHINE', actual_time: 7,
      deductions: [{ hours: 0.5 }],
      machineLines: [{ id, machine_event_id: 42, machine_time_hours: 7 }]
    }));
    const context = { seenEvents: new Set(), seenDeductionKeys: new Set() };
    const whole = reports.map(report => buildGiaCongMachineAccounting(report, events, context));
    const first = buildGiaCongMachineAccounting(reports[0], events);
    // Equivalent to the prior-report seed returned by the snapshot query.
    const second = buildGiaCongMachineAccounting(reports[1], events, {
      seenEvents: new Set([42]), seenDeductionKeys: new Set(['EVENT:42'])
    });
    assert.deepEqual([first, second], whole);
    assert.equal(first.netHours, hours === null ? null : 7);
    assert.equal(second.netHours, 0);
    assert.equal(second.deductionHours, 0);
    assert.deepEqual(reports.map(r => [r.worker_id, r.actual_time, r.deductions[0].hours]), [[1,7,0.5],[2,7,0.5]]);
  });
}
