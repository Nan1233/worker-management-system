'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateProductionMetrics } = require('../domain/productionCalculationEngine.cjs');
const { buildGiaCongMachineAccounting } = require('../services/giaCongMachineAccounting');
const { calculateEventPhysical } = require('../services/machineProductionEventService');
const { expandGiaCongMachineLines } = require('../services/gcCommonProcessExcelRows');

test('GC PRODUCT: workbook net hours, training plan, actual and KQD reconcile', () => {
  // Cắt lồng H327, AB327, AC327, AF327, AG327 and AH327.
  const metrics = calculateProductionMetrics({
    total_time: 5,
    deduction_time: 1,
    standard_output: 100,
    training_percent_snapshot: 50,
    tt_ok: 185,
    defects: [{ defect_code: 'KQD', quantity: 5 }, { defect_code: 'BAVIA', quantity: 10 }]
  }, {
    actual_time_formula: 'WORKING_MINUS_DEDUCTION',
    output_formula: 'OK_PLUS_NG',
    output_per_hour_formula: 'ENTERED_OUTPUT_DIV_ACTUAL_TIME'
  });

  assert.equal(metrics.actualTime, 4);
  assert.equal(metrics.plannedOutput, 200);
  assert.equal(metrics.enteredOutput, 200);
  assert.equal(metrics.adjustedOutput, 200);
  assert.equal(metrics.allNg, 15);
  assert.equal(metrics.ok, 185);
  assert.equal(metrics.outputPerHour, 50);

  // Cắt lồng AD327 and TỔNG ĐIỂM G5/H5 are the workbook oracle.
  const workbookAchievement = metrics.enteredOutput / metrics.plannedOutput;
  const workbookPoints = workbookAchievement >= 1.01 ? 30
    : workbookAchievement > 0.95 ? 25
    : workbookAchievement > 0.90 ? 20
    : workbookAchievement > 0.85 ? 15
    : workbookAchievement >= 0.80 ? 10 : 0;
  assert.equal(workbookAchievement, 1);
  assert.equal(workbookPoints, 25);
  // Record the known policy mismatch until GC achievement is approved.
  assert.equal(metrics.achievement, 0.5);
});

test('GC MACHINE: one event retains physical hours and output independently from worker credits', () => {
  // Shared-machine design allows both workers to receive full credit for one event.
  const physical = calculateEventPhysical({
    physicalOkQuantity: 590,
    defects: [{ defect_code: 'KQD', quantity: 10 }],
    machineTimeHours: 8,
    standardOutput: 100
  });
  const events = new Map([[71, { machine_time_hours: physical.machineTimeHours }]]);
  const lines = [
    { id: 1, machine_event_id: 71, machine_time_hours: 5, counted_output: 600, deduction_time_hours: 1 },
    { id: 2, machine_event_id: 71, machine_time_hours: 4, counted_output: 600, deduction_time_hours: 0.5 }
  ];
  const accounting = buildGiaCongMachineAccounting({ machineLines: lines }, events);
  const workerRows = expandGiaCongMachineLines(lines.map((line) => ({
    process_code: 'GC',
    operation_mode: 'MACHINE',
    machineLines: [line]
  })));

  assert.equal(accounting.grossHours, 8);
  assert.equal(physical.physicalCountedOutput, 600);
  assert.equal(physical.maximumOutput, 800);
  assert.equal(lines.reduce((sum, line) => sum + line.counted_output, 0), 1200);
  assert.deepEqual(workerRows.map(({ excelExportTimes: time }) => [
    time.totalHours, time.deductionHours, time.actualHours
  ]), [[5, 1, 4], [4, 0.5, 3.5]]);
});

test('GC MACHINE: distinct products on one machine retain both physical durations', () => {
  const report = { machineLines: [
    { id: 1, machine_id: 5, product_code: 'PX', machine_event_id: 81, machine_time_hours: 4 },
    { id: 2, machine_id: 5, product_code: 'PY', machine_event_id: 82, machine_time_hours: 3 }
  ] };
  const events = new Map([[81, { machine_time_hours: 5 }], [82, { machine_time_hours: 3 }]]);
  assert.equal(buildGiaCongMachineAccounting(report, events).grossHours, 8);
  assert.deepEqual(report.machineLines.map((line) => line.machine_time_hours), [4, 3]);
});
