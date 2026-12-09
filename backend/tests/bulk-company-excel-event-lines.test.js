'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { groupEventIdsByReport } = require('../domain/gcMachineEventGrouping.cjs');

test('physical event lines are unique within each worker report', () => {
  const grouped = groupEventIdsByReport([
    { report_id: 101, machine_event_id: 9001 },
    { report_id: 101, machine_event_id: 9001 },
    { report_id: 101, machine_event_id: 9002 },
    { report_id: 102, machine_event_id: 9001 },
    { report_id: 102, machine_event_id: 9001 },
    { report_id: 103, machine_event_id: null },
    { report_id: 104, machine_event_id: 'invalid' },
  ]);

  assert.deepEqual([...grouped.get(101)], [9001, 9002]);
  assert.deepEqual([...grouped.get(102)], [9001]);
  assert.equal(grouped.has(103), false);
  assert.equal(grouped.has(104), false);
});

test('shared physical event remains present once in each participating worker report', () => {
  const grouped = groupEventIdsByReport([
    { report_id: 101, machine_event_id: 9001 },
    { report_id: 102, machine_event_id: 9001 },
  ]);

  assert.deepEqual([...grouped.get(101)], [9001]);
  assert.deepEqual([...grouped.get(102)], [9001]);
});
