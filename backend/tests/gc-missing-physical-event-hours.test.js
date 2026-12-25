'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { addGiaCongPhysicalMachineHours } = require('../services/giaCongPhysicalMachineHours');

test('missing linked event makes gross hours unknown regardless of labor hours', () => {
  for (const grossHours of [0, 8, null]) {
    const result = addGiaCongPhysicalMachineHours({
      line: { machine_event_id: 42, machine_time_hours: 7, excel_machine_time_hours: 6 },
      events: new Map(), seenEvents: new Set(), grossHours
    });
    assert.equal(result.grossHours, null);
    assert.equal(result.eventId, 42);
  }
});

test('unknown hours remain unknown after a valid event or legacy line', () => {
  const events = new Map([[43, { machine_time_hours: 8 }]]);
  const seenEvents = new Set();
  let grossHours = 0;
  for (const line of [{ machine_event_id: 42 }, { machine_event_id: 43 }, { machine_time_hours: 3 }]) {
    ({ grossHours } = addGiaCongPhysicalMachineHours({ line, events, seenEvents, grossHours }));
  }
  assert.equal(grossHours, null);
});

test('legacy hours and valid shared-event deduplication remain unchanged', () => {
  const events = new Map([[43, { machine_time_hours: 8 }]]);
  const seenEvents = new Set();
  let grossHours = 0;
  for (const line of [{ machine_time_hours: 3 }, { machine_event_id: 43 }, { machine_event_id: 43 }]) {
    ({ grossHours } = addGiaCongPhysicalMachineHours({ line, events, seenEvents, grossHours }));
  }
  assert.equal(grossHours, 11);
});
