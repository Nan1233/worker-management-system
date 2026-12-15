'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { __test, buildCommonProcessMonthlyWorkbook } = require('../services/commonProcessMonthlyExcelService');
const { resolveReportDefects } = require('../domain/gcWorkerDefectResolver.cjs');

// These serializer tests do not need a live DB, but importing the shared
// formula-settings service creates the mysql2 pool. Close the idle pool so
// node:test workers can exit cleanly in the CI timeout budget.
test.after(async () => {
  await require('../config/db').closePool();
});

const line = (id, machine, product, hours, ok, ng, deductions = [], defects = []) => ({
  id, sort_order: id, machine_code: machine, product_code: product, machine_time_hours: hours,
  standard_output: 100, ok_quantity: ok, ng_quantity: ng,
  deductions_json: JSON.stringify(deductions), defects_json: JSON.stringify(defects)
});
const report = (overrides = {}) => ({
  id: 1, process_code: 'GC', process_name: 'Cắt lồng', operation_mode: 'MACHINE',
  worker_id: 10, worker_code: 'CN01', full_name: 'Công nhân 1', work_date: '2026-10-02', training_percent: 100,
  total_time: 12, actual_time: 10, deduction_time: 2, standard_output: 999,
  actual_output: 9999, tt_ok: 9000, tt_ng: 999,
  deductions: [{ deduction_type_id: 9, deduction_name: 'TỔNG', hours: 99 }],
  defects: [{ defect_type_id: 8, defect_name: 'Lỗi tổng', quantity: 999 }],
  machineLines: [
    line(101, 'M01', 'SP01', 4, 100, 2, [{ deduction_type_id: 1, deduction_name: 'Chờ hàng', hours: 1 }], [{ defect_type_id: 2, defect_name: 'Lỗi A', quantity: 2 }]),
    line(102, 'M02', 'SP02', 5, 200, 3, [{ deduction_type_id: 3, deduction_name: '5S', hours: 0.5 }], [{ defect_type_id: 4, defect_name: 'Lỗi B', quantity: 3 }])
  ],
  ...overrides
});

test('one machine line produces exactly one machine-worker row', () => {
  const rows = __test.expandGiaCongMachineLines([report({ machineLines: [line(101, 'M01', 'SP01', 4, 100, 2)] })]);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].worker_code, rows[0].machine_no, rows[0].actual_output], ['CN01', 'M01', 102]);
});

test('one worker operating multiple machines gets separate line-level rows without parent totals', () => {
  const rows = __test.expandGiaCongMachineLines([report()]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => [r.worker_code, r.machine_no, r.product_name]), [['CN01', 'M01', 'SP01'], ['CN01', 'M02', 'SP02']]);
  assert.deepEqual(rows.map((r) => [r.tt_ok, r.tt_ng, r.actual_output]), [[100, 2, 102], [200, 3, 203]]);
  assert.deepEqual(rows.map((r) => [r.excelExportTimes.totalHours, r.excelExportTimes.actualHours, r.excelExportTimes.deductionHours]), [[4, 3, 1], [5, 4.5, 0.5]]);
  assert.deepEqual(rows.map((r) => r.defects[0].quantity), [2, 3]);
  assert.equal(rows.reduce((sum, r) => sum + r.actual_output, 0), 305);
  assert.notEqual(rows.reduce((sum, r) => sum + r.actual_output, 0), 9999 * 2);
});

test('multiple workers and multiple machines preserve every machine-worker pair', () => {
  const a = report();
  const b = report({ id: 2, worker_id: 11, worker_code: 'CN02', full_name: 'Công nhân 2',
    machineLines: [line(201, 'M01', 'SP01', 3, 40, 0), line(202, 'M03', 'SP03', 2, 70, 1)] });
  const rows = __test.expandGiaCongMachineLines([a, b]);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => [r.worker_code, r.machine_no]), [['CN01', 'M01'], ['CN01', 'M02'], ['CN02', 'M01'], ['CN02', 'M03']]);
});

test('multiple workers sharing one machine remain separate credits; repeated builds do not duplicate rows', () => {
  const source = [
    report({ machineLines: [line(101, 'M01', 'SP01', 4, 60, 0)] }),
    report({ id: 2, worker_id: 11, worker_code: 'CN02', full_name: 'Công nhân 2', machineLines: [line(201, 'M01', 'SP01', 3, 40, 0)] })
  ];
  const first = __test.expandGiaCongMachineLines(source);
  const second = __test.expandGiaCongMachineLines(source);
  assert.deepEqual(first.map((r) => [r.worker_code, r.machine_no, r.actual_output]), [['CN01', 'M01', 60], ['CN02', 'M01', 40]]);
  assert.deepEqual(second.map((r) => [r.worker_code, r.machine_no, r.actual_output]), first.map((r) => [r.worker_code, r.machine_no, r.actual_output]));
  assert.equal(first.reduce((sum, r) => sum + r.actual_output, 0), 100);
});

test('shared physical event output is not copied into Worker monthly credits', () => {
  const sharedEventWorker = (id, workerId, workerCode, ok, ng) => report({
    id,
    worker_id: workerId,
    worker_code: workerCode,
    // Parent report values mirror the physical event and must not replace line-level Worker credit.
    tt_ok: 500,
    tt_ng: 5,
    actual_output: 505,
    machineLines: [{
      ...line(id * 100, 'M01', 'SP01', 3, ok, ng),
      machine_event_id: 8800,
      excel_machine_time_hours: 6,
      physical_ok_quantity: 500,
      physical_ng_quantity: 5,
      physical_counted_output: 505
    }]
  });

  const rows = __test.expandGiaCongMachineLines([
    sharedEventWorker(1, 10, 'CN01', 60, 2),
    sharedEventWorker(2, 11, 'CN02', 40, 3)
  ]);

  assert.deepEqual(rows.map((row) => [row.worker_code, row.tt_ok, row.tt_ng, row.actual_output]), [
    ['CN01', 60, 2, 62],
    ['CN02', 40, 3, 43]
  ]);
  assert.equal(rows.reduce((sum, row) => sum + row.tt_ok, 0), 100);
  assert.equal(rows.reduce((sum, row) => sum + row.tt_ng, 0), 5);
  assert.equal(rows.reduce((sum, row) => sum + row.actual_output, 0), 105);
  assert.notEqual(rows.reduce((sum, row) => sum + row.actual_output, 0), 505 * 2);
});

test('shared physical event time is not copied into each worker participation row', () => {
  const sharedEvent = (id, workerId, workerCode, participationHours) => report({
    id, worker_id: workerId, worker_code: workerCode,
    machineLines: [{
      ...line(id * 100, 'M01', 'SP01', participationHours, 50, 0),
      machine_event_id: 7001,
      excel_machine_time_hours: 5
    }]
  });
  const rows = __test.expandGiaCongMachineLines([
    sharedEvent(1, 10, 'CN01', 3),
    sharedEvent(2, 11, 'CN02', 1)
  ]);
  assert.deepEqual(rows.map((r) => [r.worker_code, r.excelExportTimes.totalHours, r.excelExportTimes.actualHours]), [
    ['CN01', 3, 3],
    ['CN02', 1, 1]
  ]);
  // Worker participation is 3 + 1 = 4; it must not be replaced by 5 physical hours per worker.
  assert.equal(rows.reduce((sum, r) => sum + r.excelExportTimes.totalHours, 0), 4);
});

test('historical GC reports without machineLines stay one row without fabricated machine data', () => {
  const rows = __test.expandGiaCongMachineLines([report({ machineLines: [], machine_no: '', actual_output: 120, tt_ok: 110, tt_ng: 10 })]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].machine_no, '');
  assert.equal(rows[0].actual_output, 120);
  assert.equal(rows[0].excelExportTimes, undefined);
});

test('non-GC reports are not expanded or rewritten', () => {
  const other = report({ process_code: 'MAI', process_name: 'Mài' });
  const rows = __test.expandGiaCongMachineLines([other]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0], other);
});

test('real monthly workbook serializes distinct GC rows with correct per-line metrics and styles', async (t) => {
  // This serialization test uses an isolated in-memory formula policy. Do not
  // let the exporter open the test or production DB through formulaSettingsService.
  const db = require('../config/db');
  const originalPromise = db.promise;
  db.promise = () => ({
    query: async (sql) => {
      if (/FROM processes/.test(sql)) return [[{ id: 1, process_code: 'GC', process_name: 'Gia công' }], []];
      if (/FROM production_formula_settings/.test(sql)) return [[{
        scope_code: 'PROCESS:GC', process_id: 1, effective_from: null, effective_to: null,
        apply_training_percent: 1, output_formula: 'ENTERED_OUTPUT',
        output_per_hour_formula: 'ADJUSTED_OUTPUT_DIV_ACTUAL_TIME',
        achievement_formula: 'OUTPUT_DIV_PLANNED_OUTPUT', ng_rate_formula: 'NG_DIV_OK_PLUS_NG',
        actual_time_formula: 'DATABASE_SNAPSHOT', threshold_red: 80, threshold_orange: 95,
        threshold_yellow: 100, threshold_green: 110, version_no: 1
      }], []];
      if (/FROM production_formula_setting_versions/.test(sql)) return [[], []];
      throw new Error(`Unexpected formula settings query: ${sql}`);
    }
  });
  t.after(() => { db.promise = originalPromise; });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ktc-gc-monthly-excel-'));
  const oldRoot = process.env.EXCEL_EXPORT_ROOT;
  process.env.EXCEL_EXPORT_ROOT = root;
  t.after(async () => {
    if (oldRoot === undefined) delete process.env.EXCEL_EXPORT_ROOT;
    else process.env.EXCEL_EXPORT_ROOT = oldRoot;
    await fs.rm(root, { recursive: true, force: true });
  });
  const source = [
    report(),
    report({ id: 2, worker_id: 11, worker_code: 'CN02', full_name: 'Công nhân 2',
      machineLines: [line(201, 'M03', 'SP03', 2, 40, 1)] })
  ];
  const result = await buildCommonProcessMonthlyWorkbook(source, '2026-10');
  const out = new ExcelJS.Workbook();
  await out.xlsx.readFile(result.archivePath);
  const sheet = out.getWorksheet('Cắt lồng');
  assert.ok(sheet);
  assert.deepEqual([sheet.getCell('D3').value, sheet.getCell('D4').value, sheet.getCell('D5').value], ['M01', 'M02', 'M03']);
  assert.deepEqual([sheet.getCell('B3').value, sheet.getCell('B4').value, sheet.getCell('B5').value], ['CN01', 'CN01', 'CN02']);
  assert.deepEqual([sheet.getCell('AC3').value, sheet.getCell('AC4').value, sheet.getCell('AC5').value], [102, 203, 41]);
  assert.deepEqual([sheet.getCell('G3').value, sheet.getCell('H3').value, sheet.getCell('G4').value, sheet.getCell('H4').value], [4, 3, 5, 4.5]);
  assert.deepEqual([sheet.getCell('AB3').value, sheet.getCell('AB4').value], [300, 450]);
  assert.deepEqual([sheet.getCell('AD3').value, sheet.getCell('AD4').value], [102 / 300, 203 / 450]);
  assert.ok(sheet.getRow(3).height > 0);
  assert.equal(sheet.getCell('AD3').numFmt, '0.00%');

  // A repeated export replaces the monthly workbook; it must not append duplicate rows.
  await buildCommonProcessMonthlyWorkbook(source, '2026-10');
  const repeated = new ExcelJS.Workbook();
  await repeated.xlsx.readFile(result.archivePath);
  const repeatedSheet = repeated.getWorksheet('Cắt lồng');
  assert.deepEqual([repeatedSheet.getCell('D3').value, repeatedSheet.getCell('D4').value, repeatedSheet.getCell('D5').value], ['M01', 'M02', 'M03']);
  assert.equal(repeatedSheet.getCell('B6').value, null);
});

test('Desktop GC MACHINE export resolves worker NG details from machine lines without importing physical event defects', () => {
  const persistedByLine = new Map([
    [101, [{ defect_type_id: 1, defect_type_code: 'KQD', defect_name: 'KQD', quantity: 2 }]]
  ]);
  const lines = [
    { id: 101, machine_event_id: 8800 },
    { id: 102, machine_event_id: 8800, defects_json: JSON.stringify([
      { defect_type_id: 2, defect_type_code: 'BAVIA', defect_name: 'Bavia', quantity: 3 }
    ]) },
    // No worker line defect snapshot: physical event fallback must not become worker credit.
    { id: 103, machine_event_id: 8800 }
  ];
  const result = resolveReportDefects({
    processCode: 'GC',
    operationMode: 'MACHINE',
    reportDefects: [],
    machineLines: lines,
    machineDefectsByLine: persistedByLine
  });

  assert.deepEqual(result.map((item) => [item.defect_type_code, item.quantity]), [
    ['KQD', 2],
    ['BAVIA', 3]
  ]);
  assert.equal(result.reduce((sum, item) => sum + item.quantity, 0), 5);
});

test('Desktop GC MACHINE export prefers report-level defect snapshot and never expands other modes', () => {
  const reportDefects = [{ defect_type_code: 'REPORT', quantity: 4 }];
  const machineLines = [{ id: 101, defects_json: JSON.stringify([{ defect_type_code: 'LINE', quantity: 9 }]) }];
  const machineDefectsByLine = new Map();

  assert.strictEqual(resolveReportDefects({
    processCode: 'GC', operationMode: 'MACHINE', reportDefects, machineLines, machineDefectsByLine
  }), reportDefects);
  assert.deepEqual(resolveReportDefects({
    processCode: 'GC', operationMode: 'WORKER', reportDefects: [], machineLines, machineDefectsByLine
  }), []);
  assert.deepEqual(resolveReportDefects({
    processCode: 'MAI', operationMode: 'MACHINE', reportDefects: [], machineLines, machineDefectsByLine
  }), []);
});
