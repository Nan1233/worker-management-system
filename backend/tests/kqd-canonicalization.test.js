const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateProductionOutput } = require('../../shared/productionOutput.cjs');
const { recalculateReportOutput } = require('../services/productionOutputCalculationService');
const { calculateProductionMetrics } = require('../domain/productionCalculationEngine.cjs');

const defects = [
  { defect_code: 'BAVIA', quantity: 6 },
  { defect_code: 'KQD', quantity: 4 }
];

test('KQD is counted as an ordinary NG defect in production output', () => {
  const result = calculateProductionOutput({ ok: 90, defects });
  assert.equal(result.totalNg, 10);
  assert.equal(result.countedNg, 10);
  assert.equal(result.actualOutput, 100);
});

test('legacy exclusion flags cannot change output calculation', () => {
  const enabled = calculateProductionOutput({ ok: 90, defects, excludeKqdFromTt: true });
  const disabled = calculateProductionOutput({ ok: 90, defects, excludeKqdFromTt: false });
  assert.equal(enabled.actualOutput, 100);
  assert.equal(disabled.actualOutput, 100);
  assert.equal(enabled.countedNg, 10);
});

test('temp and approved edit recalculation counts all NG and preserves OK', () => {
  const result = recalculateReportOutput({ ttOk: 90, defects, excludeKqdFromTtSnapshot: 1 });
  assert.equal(result.actualOutput, 100);
  assert.equal(result.ttOk, 90);
  assert.equal(result.totalNg, 10);
});

test('production metrics ignore legacy KQD policy snapshots', () => {
  const metrics = calculateProductionMetrics({
    tt_ok: 90, tt_ng: 10, actual_output: 100, actual_time: 1, total_time: 1,
    deduction_time: 0, standard_output: 100, training_percent_snapshot: 100,
    exclude_kqd_from_tt_snapshot: 1, exclude_kqd_from_tt: 1, defects
  }, { output_formula: 'OK_PLUS_NG', apply_training_percent: 0 });
  assert.equal(metrics.countedNg, 10);
  assert.equal(metrics.enteredOutput, 100);
});

test('KQD remains a named defect category, not an output policy', () => {
  const kqd = defects.find((item) => item.defect_code === 'KQD');
  assert.ok(kqd);
  assert.equal(kqd.quantity, 4);
});

test('backend validator, shared output rule, Desktop engine and Excel loader agree: KQD is never excluded', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { calculateActualOutput, calculateCountedNg } = require('../utils/outputCalculation');
  const desktop = require('../../desktop/electron/productionCalculationEngine.cjs');
  const kqdDefects = [{ defect_code: 'KQD', quantity: 3 }, { defect_code: 'BAVIA', quantity: 2 }];
  // Backend validator formula (reportValidation / reportBusinessValidationService use calculateActualOutput).
  assert.equal(calculateCountedNg(kqdDefects), 5);
  assert.equal(calculateActualOutput({ ttOk: 100, defects: kqdDefects }), 105);
  // Desktop Excel engine counts the same NG, with or without legacy flags.
  const report = { process_code: 'CAN', operation_mode: 'MANUAL', tt_ok: 100, tt_ng: 5, actual_output: 105, defects: kqdDefects };
  assert.equal(desktop.calculateNg(report).countedNg, 5);
  assert.equal(desktop.calculateNg({ ...report, exclude_kqd_from_tt_snapshot: 1 }).countedNg, 5);
  // Server-side Excel/company-data code paths carry no KQD exclusion branch.
  for (const rel of ['services/consolidatedExcelExportService.js', 'services/bulkCompanyExcelDataService.js', 'services/monthlyExcelService.js', 'services/companyExcelExportService.js', 'utils/reportValidation.js', 'services/reportBusinessValidationService.js']) {
    const source = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    assert.doesNotMatch(source, /exclude_kqd_from_tt|excludeKqd|kqdExclusion/, rel);
  }
});

test('CAN edit recalculation preserves decimal OK and all NG including KQD', () => {
  assert.deepEqual(recalculateReportOutput({ processId: 8, ttOk: 10.12, defects: [
    { defect_code: 'KQD', quantity: 0.1 }, { defect_code: 'BAVIA', quantity: 0.2 }
  ] }), { ttOk: 10.12, totalNg: 0.3, countedNg: 0.3, actualOutput: 10.42 });
});

test('CAN decimal recalculation accepts zero and decimal strings', () => {
  assert.deepEqual(recalculateReportOutput({ processId: 8, ttOk: '0.00', defects: [
    { quantity: '0.01' }, { quantity: '0.02' }
  ] }), { ttOk: 0, totalNg: 0.03, countedNg: 0.03, actualOutput: 0.03 });
});

test('CAN decimal recalculation rejects excess precision and negative quantities', () => {
  for (const quantity of [0.001, -0.01]) {
    assert.throws(() => recalculateReportOutput({ processId: 8, ttOk: 1, defects: [{ quantity }] }), RangeError);
  }
});
