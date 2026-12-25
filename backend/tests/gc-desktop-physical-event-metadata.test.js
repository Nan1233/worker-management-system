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

test('physical deduction cannot be claimed without valid gross machine hours', () => {
  for (const gross of [null, '', undefined, -1, 'bad', 0.5]) {
    const book = workbook();
    metadata.addPhysicalMachineEventsMetadata(book, { physicalMachineEvents: [{
      id: 17, status: 'approved', machine_time_hours: gross, physical_deduction_hours: 1
    }] });
    const header = book.rows[0], row = book.rows[1];
    assert.equal(row[header.indexOf('machine_deduction_hours')], null, String(gross));
    assert.equal(row[header.indexOf('machine_deduction_status')], 'PHYSICAL_DEDUCTION_UNKNOWN');
  }
});

test('valid physical gross hours and deduction remain authoritative', () => {
  const book = workbook();
  metadata.addPhysicalMachineEventsMetadata(book, { physicalMachineEvents: [{
    id: 18, status: 'approved', machine_time_hours: 12, physical_deduction_hours: 1
  }] });
  const header = book.rows[0], row = book.rows[1];
  assert.equal(row[header.indexOf('machine_deduction_hours')], 1);
  assert.equal(row[header.indexOf('machine_deduction_status')], 'TOTAL_ONLY_NO_BREAKDOWN');
});

test('physical audit quantities reject negative, fractional and unsafe values without inventing zero', () => {
  for (const invalid of [-1, '1.5', Number.MAX_SAFE_INTEGER + 1, 'NaN']) {
    const book = workbook();
    metadata.addPhysicalMachineEventsMetadata(book, { physicalMachineEvents: [{
      id: 19, status: 'approved', physical_ok_quantity: invalid,
      physical_ng_quantity: 0, physical_counted_output: invalid,
      physical_total_output: invalid, machine_time_hours: 1.5, standard_output: 0.5
    }] });
    const header = book.rows[0], row = book.rows[1];
    for (const field of ['physical_ok', 'physical_counted_output', 'physical_total_output']) {
      assert.equal(row[header.indexOf(field)], null, String(invalid) + ':' + field);
    }
    assert.equal(row[header.indexOf('physical_ng')], 0);
    assert.equal(row[header.indexOf('machine_time_hours')], 1.5);
    assert.equal(row[header.indexOf('standard_output')], 0.5);
  }
});
