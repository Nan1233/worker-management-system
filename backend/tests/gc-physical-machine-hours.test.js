'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { addGiaCongPhysicalMachineHours } = require('../services/giaCongPhysicalMachineHours');
const { buildGiaCongMachineAccounting } = require('../services/giaCongMachineAccounting');

test('GC physical event time is counted once across shared worker lines', () => {
  const events = new Map([[7, { machine_time_hours: 8 }]]);
  const seenEvents = new Set();
  const line = { machine_event_id: 7, machine_time_hours: 4 };
  const first = addGiaCongPhysicalMachineHours({ line, events, seenEvents, grossHours: 0 });
  const second = addGiaCongPhysicalMachineHours({ line, events, seenEvents, grossHours: first.grossHours });
  assert.equal(first.grossHours, 8);
  assert.equal(second.grossHours, 8);
  assert.equal(second.hasPhysicalEvent, true);
});

test('GC missing linked event never falls back to worker machine hours', () => {
  const missing = addGiaCongPhysicalMachineHours({ line: { machine_event_id: 999, machine_time_hours: 8 },
    events: new Map(), seenEvents: new Set(), grossHours: 0 });
  assert.equal(missing.grossHours, null);
  assert.equal(missing.hasPhysicalEvent, false);
  const result = buildGiaCongMachineAccounting({ machineLines: [{ machine_event_id: 999, machine_time_hours: 8 }] }, new Map());
  assert.equal(result.source, 'MACHINE_EVENT_MISSING');
  assert.equal(result.grossHours, null);
});

test('GC unlinked legacy line uses Excel machine hours when available', () => {
  const result = addGiaCongPhysicalMachineHours({ line: { machine_time_hours: 4, excel_machine_time_hours: 6 },
    events: new Map(), seenEvents: new Set(), grossHours: 1 });
  assert.equal(result.grossHours, 7);
});

test('invalid stored physical machine duration is unknown, not a zero-hour event',()=>{
 for(const value of [null,'',-2,'invalid']){
  const result=addGiaCongPhysicalMachineHours({line:{machine_event_id:7,machine_time_hours:4},events:new Map([[7,{machine_time_hours:value}]]),seenEvents:new Set(),grossHours:0});
  assert.equal(result.grossHours,null,String(value));
 }
 const long=addGiaCongPhysicalMachineHours({line:{machine_event_id:7},events:new Map([[7,{machine_time_hours:18}]]),seenEvents:new Set(),grossHours:0});
 assert.equal(long.grossHours,18,'physical machine time may exceed 12 hours');
});

test('GC physical deduction blank is unknown while explicit zero remains valid', () => {
  for (const value of [null, undefined, '', '  ', -1, 'invalid', 0, '0']) {
    const result = buildGiaCongMachineAccounting({machineLines:[{machine_event_id:7,deduction_time_hours:1}]}, new Map([[7,{machine_time_hours:8,physical_deduction_hours:value}]]));
    const valid = value === 0 || value === '0';
    assert.equal(result.deductionHours, valid ? 0 : null);
    assert.equal(result.netHours, valid ? 8 : null);
  }
});
