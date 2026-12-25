'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { TEMPLATE_SHEETS, sheetForProcess, safeSheetName, groupReportsByProcessSheet, getProcessDetailTypes } = require('../services/commonProcessExcelGrouping');

test('process sheets preserve fixed legacy names and safe fallback', () => {
  assert.ok(TEMPLATE_SHEETS.includes('Cắt lồng'));
  assert.equal(sheetForProcess('Gia công cắt lồng'), 'Cắt lồng');
  assert.equal(sheetForProcess('Mài'), 'TT Mài');
  assert.equal(safeSheetName('A/B:C'), 'A B C');
  assert.ok(safeSheetName('x'.repeat(40)).length <= 31);
});

test('grouping preserves input order and assigns reports to process sheets', () => {
  const a = { process_name: 'Mài', id: 1 };
  const b = { process_name: 'Cán', id: 2 };
  const c = { process_name: 'Mài', id: 3 };
  const grouped = groupReportsByProcessSheet([a, b, c]);
  assert.deepEqual(grouped.get('TT Mài'), [a, c]);
  assert.deepEqual(grouped.get('CÁN'), [b]);
});

test('catalogs prioritize machine deductions and preserve legacy ID deduplication', () => {
  const items = [{ excelExportTimes: { hasMachine: true, deductions: [
    { deduction_type_id: 2, name: '5S', sort_order: 2 },
    { deduction_type_id: 1, name: 'Chuyển mã', sort_order: 1 }
  ] }, deductions: [{ id: 9, name: 'worker-only' }], defects: [
    { defect_type_id: 3, name: 'NG', sort_order: 1 }
  ] }];
  const { processDeductions, processDefects } = getProcessDetailTypes(items);
  assert.deepEqual(processDeductions.map(x => x.deduction_type_id), [1, 2]);
  assert.equal(processDefects[0].defect_type_id, 3);
});

test('process-code routing wins over ambiguous display names', () => {
  const reports = [
    { process_code: 'GC', process_name: 'Máy tự động', id: 1 },
    { process_code: 'K2', process_name: 'Kiểm tra', id: 2 },
    { process_code: 'SX3', process_name: 'Phân xưởng 3', id: 3 }
  ];
  const grouped = groupReportsByProcessSheet(reports);
  assert.deepEqual(grouped.get('Cắt lồng'), [reports[0]]);
  assert.deepEqual(grouped.get('TT Kiểm 2'), [reports[1]]);
  assert.deepEqual(grouped.get('SẢN XUẤT 3'), [reports[2]]);
});

test('CAN defect header catalogue follows the same merged source as Excel rows', () => {
  const report = { process_code: 'CAN', tt_ng: 2, defects: [],
    machineLines: [{ defects: [{ defect_type_id: 7, defect_name: 'NG 7', quantity: 2 }] }]
  };
  const result = getProcessDetailTypes([report]);
  assert.ok(result.processDefects.some(item => Number(item.defect_type_id) === 7));
});
