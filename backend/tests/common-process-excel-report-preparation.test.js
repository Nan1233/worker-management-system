'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { dateKey, prepareCommonProcessExcelReports } = require('../services/commonProcessExcelReportPreparation');

test('report preparation sorts dates then worker codes numerically', () => {
  const reports = [
    { id: 3, process_code: 'MAI', worker_code: '10', work_date: '2026-11-11', total_time: 2 },
    { id: 2, process_code: 'MAI', worker_code: '2', work_date: '2026-11-11', total_time: 3 },
    { id: 1, process_code: 'MAI', worker_code: '9', work_date: '2026-11-10', total_time: 4 }
  ];
  const prepared = prepareCommonProcessExcelReports(reports);
  assert.deepEqual(prepared.map(x => x.id), [1, 2, 3]);
  assert.deepEqual(prepared.map(x => x.excelExportTimes.totalHours), [4, 3, 2]);
});

test('report preparation preserves existing export time snapshots', () => {
  const snapshot = { hasMachine: true, totalHours: 8, actualHours: 7, deductionHours: 1, deductions: [] };
  const prepared = prepareCommonProcessExcelReports([{ process_code: 'MAI', excelExportTimes: snapshot }]);
  assert.strictEqual(prepared[0].excelExportTimes, snapshot);
});

test('dateKey preserves ISO calendar dates without UTC conversion', () => {
  assert.equal(dateKey('2026-11-10T23:59:00Z'), '2026-11-10');
  assert.equal(dateKey(''), '');
});

test('approved parent identities are deduplicated before GC line expansion', () => {
  const first = { id: 12, process_code: 'GC', worker_code: '1234', work_date: '2026-12-20', machineLines: [
    { id: 120, machine_code: 'C1', machine_time_hours: 3, ok_quantity: 4, ng_quantity: 0 }
  ] };
  const rows = prepareCommonProcessExcelReports([first, { ...first }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]._gcMachineLineId, 120);
});

test('shared physical event is additive only on first row, never workers time', () => {
  const event = { id: 30, machine_time_hours: 9, physical_deduction_hours: 2 };
  const base = { process_code: 'GC', work_date: '2026-12-20', eventLines: [event], machineLines: [
    { machine_event_id: 30, excel_machine_time_hours: 9, machine_time_hours: 3, ok_quantity: 1, ng_quantity: 0 }
  ] };
  const rows = prepareCommonProcessExcelReports([{ ...base, id: 1, worker_code: '1001' }, { ...base, id: 2, worker_code: '1002' }]);
  assert.deepEqual(rows.map(r => r.excelExportTimes.totalHours), [3, 3]);
  assert.deepEqual(rows.map(r => r._gcAggregatePhysicalHours), [9, 0]);
  assert.deepEqual(rows.map(r => r._gcPhysicalEventDuplicate), [false, true]);
});
