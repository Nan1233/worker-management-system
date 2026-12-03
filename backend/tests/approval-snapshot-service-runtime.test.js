'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { createApprovalSnapshotValidator } = require('../services/productionTempApprovalSnapshotService');

function setup(lines = [], result = {}) {
  const events = [];
  const connection = {};
  const eventContext = {};
  const original = Module._load;
  Module._load = function (request, parent, ...args) {
    if (parent?.filename.endsWith('/productionTempApprovalSnapshotService.js')) {
      if (request === '../utils/gcMachineWorkType') return { explicitGcWorkType: input => { events.push(['workType', input]); return input.isGc ? 'Lồng' : null; } };
      if (request === './standardResolutionService') return { assertStandardSnapshotConsistency: input => { events.push(['snapshot', input]); } };
      if (request === './machineProductionEventService') return {
        prepareApprovedEventContext: async (conn, input) => { assert.strictEqual(conn, connection); events.push(['prepare', input.lines]); return eventContext; },
        assertApprovedEventForTempLine: async (conn, input) => { assert.strictEqual(conn, connection); assert.strictEqual(input.context, eventContext); events.push(['event', input.line]); },
      };
    }
    return original.call(this, request, parent, ...args);
  };
  let validate;
  try {
    ({ validateApprovalSnapshot: validate } = createApprovalSnapshotValidator({ getTempMachineLines: async (id, conn) => { assert.strictEqual(conn, connection); events.push(['read', id]); return lines; } }));
  } finally { Module._load = original; }
  const resolver = {
    warmUp: async input => { events.push(['warmUp', input]); },
    resolveStandard: async input => { events.push(['resolve', input]); return result; },
  };
  return { validate, resolver, connection, events };
}

test('machine snapshot preserves connection, cached lines and validation order', async () => {
  const lines = [{ machine_code: 'ML5', product_code: 'GFM', standard_output: 510, standard_version_id: 7, machine_standard_id: 9 }, { machine_code: 'ML6', product_code: 'GFM', standard_output: 510 }];
  const { validate, resolver, connection, events } = setup(lines);
  const cache = new Map();
  await validate({ id: 4, process_id: 1, work_date: '2026-12-01', operation_mode: 'MACHINE' }, connection, resolver, cache);
  assert.strictEqual(cache.get(4), lines);
  assert.deepEqual(events.map(e => e[0]), ['read', 'prepare', 'warmUp', 'event', 'resolve', 'snapshot', 'event', 'resolve', 'snapshot']);
  assert.equal(events[4][1].standardVersionId, 7);
  assert.equal(events[4][1].machineStandardId, 9);
  assert.equal(events[5][1].standardOutput, 510);
});

test('missing machine lines fail before event or standard lookup', async () => {
  const { validate, resolver, connection, events } = setup();
  await assert.rejects(validate({ id: 4, operation_mode: 'MACHINE' }, connection, resolver), { status: 422, code: 'STANDARD_SNAPSHOT_MISSING', isPublic: true });
  assert.deepEqual(events, [['read', 4]]);
});

test('manual GC resolution keeps saved work type and snapshot identifiers', async () => {
  const { validate, resolver, connection, events } = setup();
  await validate({ id: 5, process_id: 1, product_name: 'GFM', operation_type: 'NEST', standard_output: 510, standard_version_id: 7 }, connection, resolver);
  assert.deepEqual(events.map(e => e[0]), ['workType', 'resolve', 'snapshot']);
  assert.equal(events[1][1].workType, 'Lồng');
  assert.equal(events[2][1].standardVersionId, 7);
});

test('parent other-work bypasses resolver only when snapshot is zero', async () => {
  const { validate, resolver, connection, events } = setup();
  const report = { process_id: 1, extra_data: '{"non_product_work":true}', standard_output: 0 };
  await validate(report, connection, resolver);
  await assert.rejects(validate({ ...report, standard_output: 1 }, connection, resolver), { status: 422, code: 'NON_PRODUCT_WORK_SNAPSHOT_MISMATCH' });
  assert.deepEqual(events, []);
});

test('CVK other-work still resolves and rejects nonzero snapshot IDs', async () => {
  const { validate, resolver, connection, events } = setup([], { nonProductWork: true });
  const report = { process_id: 30002, extra_data: { non_product_work: true }, standard_output: 0 };
  await validate(report, connection, resolver);
  await assert.rejects(validate({ ...report, standard_version_id: 1 }, connection, resolver), { status: 422, code: 'NON_PRODUCT_WORK_SNAPSHOT_MISMATCH' });
  assert.deepEqual(events.map(e => e[0]), ['workType', 'resolve', 'workType', 'resolve']);
});
