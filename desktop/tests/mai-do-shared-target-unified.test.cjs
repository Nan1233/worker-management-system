'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateProductionMetrics } = require('../electron/productionCalculationEngine.cjs');

for (const process_code of ['MAI', 'DO']) {
  test(process_code + ' worker target uses historical training and net hours', () => {
    const report = { process_code, total_time: 9, deduction_time: 1, actual_time: 8,
      standard_output: 100, training_percent_snapshot: 80, actual_output: 640, tt_ok: 640, tt_ng: 0 };
    const plain = calculateProductionMetrics(report);
    assert.equal(plain.plannedOutput, 640);
    assert.equal(plain.achievement, plain.adjustedOutput / 640);
    const machine = calculateProductionMetrics({ ...report, actual_time: 0,
      machinePerformance: { machine_count: 1, maximum_output: 900 } });
    assert.equal(machine.plannedOutput, 640);
    assert.equal(machine.achievement, machine.adjustedOutput / 640);
    assert.equal(machine.outputPerHour, machine.adjustedOutput / 8);
    assert.equal(machine.actualTime, 0);
    const missing = calculateProductionMetrics({ ...report, training_percent_snapshot: null });
    assert.equal(missing.plannedOutput, null);
    assert.equal(missing.achievement, null);
  });
}

const { reportSnapshot } = require('../electron/monthlyWorkbookLocal.cjs')._private;
for (const process_code of ['MAI', 'DO']) {
  test(process_code + ' Excel snapshot ignores stale derived metrics without changing saved hours', () => {
    const report = { process_code, status: 'approved', total_time: 9, deduction_time: 1, actual_time: 0,
      standard_output: 100, training_percent_snapshot: 80, actual_output: 640, tt_ok: 640, tt_ng: 0,
      machinePerformance: { machine_count: 1, maximum_output: 900 },
      calculationSnapshot: { trainingFactor: 1, standard: 999, adjustedOutput: 999, actualTime: 99,
        plannedOutput: 999, achievement: 1, outputPerHour: 999 } };
    const metrics = calculateProductionMetrics(report);
    const snapshot = reportSnapshot(report);
    assert.deepEqual([snapshot.training, snapshot.standard, snapshot.output, snapshot.actualTime,
      snapshot.plannedOutput, snapshot.achievement, snapshot.outputPerHour],
      [metrics.trainingFactor, metrics.standard, metrics.adjustedOutput, 0, 640,
        metrics.adjustedOutput / 640, metrics.adjustedOutput / 8]);
    assert.equal(report.actual_time, 0);
    assert.equal(report.calculationSnapshot.actualTime, 99);
  });
}

for (const process_code of ['MAI','DO']) {
  test(process_code + ' saved MACHINE mode recovers net hours without machine metadata', () => {
    const report = { process_code, operation_mode: 'MACHINE', total_time: 9, deduction_time: 1, actual_time: 0, standard_output: 100, training_percent_snapshot: 80, actual_output: 640, tt_ok: 640, tt_ng: 0 };
    assert.equal(calculateProductionMetrics(report).plannedOutput, 640);
    assert.equal(calculateProductionMetrics({...report, operation_mode: 'MANUAL'}).plannedOutput, 0);
    assert.equal(calculateProductionMetrics({...report, deduction_time: -1}).plannedOutput, 0);
  });
}

for (const process_code of ['MAI','DO']) {
  test(process_code + ' missing saved output is not reconstructed from OK and NG', () => {
    const report = { process_code, actual_time: 8, standard_output: 100, training_percent_snapshot: 80, actual_output: null, tt_ok: 640, tt_ng: 10 };
    const metrics = calculateProductionMetrics(report, { output_formula: 'OK_PLUS_NG' });
    assert.equal(metrics.adjustedOutput, null);
    assert.equal(metrics.achievement, null);
    assert.equal(metrics.outputPerHour, null);
  });
}

for (const process_code of ['MAI','DO']) {
  test(process_code + ' historical training is required and never clamped', () => {
    const report = { process_code, actual_time: 8, standard_output: 100, actual_output: 640, training_percent: 100 };
    for (const training_percent_snapshot of [undefined, null, '', -1, 101, 'invalid']) {
      const metrics = calculateProductionMetrics({...report, training_percent_snapshot});
      assert.equal(metrics.plannedOutput, null);
      assert.equal(metrics.achievement, null);
    }
    assert.equal(calculateProductionMetrics(report).plannedOutput, null);
    assert.equal(calculateProductionMetrics({...report, training_percent_snapshot: 0}).plannedOutput, 0);
    assert.equal(calculateProductionMetrics({...report, training_percent_snapshot: 80}).plannedOutput, 640);
  });
}
