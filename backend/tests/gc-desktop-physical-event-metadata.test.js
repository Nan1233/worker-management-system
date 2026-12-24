'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPhysicalMachineMetadata } = require('../../desktop/electron/monthlyWorkbookPhysicalEvents.cjs');

function workbook() {
  const rows = [];
  return {
    rows,
    getWorksheet() { return null; },
    addWorksheet() {
      return { state: 'visible', addRow(row) { rows.push(row); } };
    }
  };
}
const metadata = createPhysicalMachineMetadata({
  asText: value => value == null ? '' : String(value),
  asNumber: value => Number(value)
});

test('Desktop physical event metadata keeps missing quantities and hours unknown', () => {
  const book = workbook();
  metadata.addPhysicalMachineEventsMetadata(book, { physicalMachineEvents: [
    { id: 7, status: 'approved', physical_ok_quantity: null,
      physical_ng_quantity: '', physical_counted_output: undefined,
      physical_total_output: 0, machine_time_hours: null,
      maximum_output: '', standard_output: '100' }
  ] });
  const header = book.rows[0], values = book.rows[1];
  const get = name => values[header.indexOf(name)];
  assert.equal(get('physical_ok'), null);
  assert.equal(get('physical_ng'), null);
  assert.equal(get('physical_counted_output'), null);
  assert.equal(get('physical_total_output'), 0);
  assert.equal(get('machine_time_hours'), null);
  assert.equal(get('maximum_output'), null);
  assert.equal(get('standard_output'), 100);
});

test('Desktop physical event metadata writes one row per physical event ID', () => {
  const book = workbook();
  metadata.addPhysicalMachineEventsMetadata(book, { physicalMachineEvents: [
    { id: 7, status: 'approved' }, { id: 7, status: 'approved' }
  ] });
  assert.equal(book.rows.length, 2);
});

test('Desktop refuses invalid and unapproved physical event ledger entries', () => {
  for (const event of [
    { id: 'bad', status: 'approved' },
    { id: 1.5, status: 'approved' },
    { id: 0, status: 'approved' },
    { id: Number.MAX_SAFE_INTEGER + 1, status: 'approved' },
    { id: 7, status: 'pending' },
    { id: 7, status: null }
  ]) {
    assert.throws(() => metadata.addPhysicalMachineEventsMetadata(workbook(), {
      physicalMachineEvents: [event]
    }), /Invalid approved physical machine event/);
  }
});

test('Desktop accepts duplicate approved event identity once and rejects bad later rows', () => {
  const book = workbook();
  metadata.addPhysicalMachineEventsMetadata(book, { physicalMachineEvents: [
    { id: 7, status: 'approved' }, { id: '7', status: 'approved' }
  ] });
  assert.equal(book.rows.length, 2);
  assert.throws(() => metadata.addPhysicalMachineEventsMetadata(workbook(), {
    physicalMachineEvents: [{ id: 7, status: 'approved' }, { id: 8, status: 'pending' }]
  }), /Invalid approved physical machine event/);
});

test('physical audit metadata labels paged events and full monthly ledger distinctly', () => {
  for (const scope of ['PAGE_LINKED_APPROVED_EVENTS', 'MONTH_APPROVED_EVENTS']) {
    const book = workbook();
    metadata.addPhysicalMachineEventsMetadata(book, {
      physicalMachineEventsScope: scope,
      physicalMachineEvents: [{ id: 7, status: 'approved' }]
    });
    const header = book.rows[0], values = book.rows[1];
    assert.equal(values[header.indexOf('physical_ledger_scope')], scope);
  }
});
