'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateGcPhysicalEventOutput } = require('../services/machinePerformanceService');

const event = { id: 71, status: 'approved', physical_ok_quantity: 90,
  physical_ng_quantity: 10, physical_total_output: 100 };
const lines = [{ machine_event_id: 71 }, { machine_event_id: 71 }];

test('two participation lines referencing one physical event count output once', () => {
  assert.deepEqual(calculateGcPhysicalEventOutput(lines, new Map([[71, event]])), {
    total_ok: 90, total_ng: 10, total_output: 100, event_count: 1
  });
});

test('one physical event across two reports counts once with shared context', () => {
  const context = { seenEvents: new Set() };
  const events = new Map([[71, event]]);
  const first = calculateGcPhysicalEventOutput([{ machine_event_id: 71 }], events, context);
  const second = calculateGcPhysicalEventOutput([{ machine_event_id: 71 }], events, context);
  assert.equal(first.total_output, 100);
  assert.equal(second.total_output, 0);
  assert.equal(second.event_count, 0);
});

test('missing or unapproved event is unknown, never fabricated as zero', () => {
  for (const events of [new Map(), new Map([[71, { ...event, status: 'pending' }]])]) {
    const result = calculateGcPhysicalEventOutput(lines, events);
    assert.equal(result.total_output, null);
    assert.equal(result.total_ok, null);
  }
});

test('invalid and unsafe event quantity is rejected', () => {
  for (const changes of [
    { physical_ng_quantity: 1.5 },
    { physical_total_output: 99 },
    { physical_ok_quantity: Number.MAX_SAFE_INTEGER, physical_ng_quantity: 10, physical_total_output: Number.MAX_SAFE_INTEGER + 10 }
  ]) {
    const result = calculateGcPhysicalEventOutput(lines, new Map([[71, { ...event, ...changes }]]));
    assert.equal(result.total_output, null);
  }
});

test('unlinked legacy line does not become an invented physical event', () => {
  assert.deepEqual(calculateGcPhysicalEventOutput([{ machine_event_id: null }], new Map()), {
    total_ok: 0, total_ng: 0, total_output: 0, event_count: 0
  });
});

test('null physical event quantity remains unknown rather than zero', () => {
  for (const field of ['physical_ok_quantity', 'physical_ng_quantity', 'physical_total_output']) {
    const result = calculateGcPhysicalEventOutput(lines, new Map([[71, { ...event, [field]: null }]]));
    assert.equal(result.total_output, null, field);
  }
});

test('invalid second event does not consume valid first event identity', () => {
  const context = { seenEvents: new Set() };
  const events = new Map([[71, event], [72, { ...event, id: 72, physical_total_output: null }]]);
  const failed = calculateGcPhysicalEventOutput(
    [{ machine_event_id: 71 }, { machine_event_id: 72 }], events, context
  );
  assert.equal(failed.total_output, null);
  assert.equal(context.seenEvents.size, 0);
  const retry = calculateGcPhysicalEventOutput([{ machine_event_id: 71 }], events, context);
  assert.equal(retry.total_output, 100);
  assert.deepEqual([...context.seenEvents], [71]);
});

test('malformed present physical event IDs fail closed rather than masquerade as legacy unlinked', () => {
  for (const badId of ['not-an-id', '0', -3, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const result = calculateGcPhysicalEventOutput([{ machine_event_id: badId }], new Map());
    assert.equal(result.total_output, null, String(badId));
    assert.equal(result.event_count, null, String(badId));
  }
});

test('blank and null event links remain supported legacy unlinked participation', () => {
  const result = calculateGcPhysicalEventOutput([
    { machine_event_id: null }, { machine_event_id: '' }
  ], new Map());
  assert.equal(result.event_count, 0);
  assert.equal(result.total_output, 0);
});
