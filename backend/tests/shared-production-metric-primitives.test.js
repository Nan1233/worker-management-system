'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const shared = require('../../shared/productionMetricPrimitives.cjs');
const backend = require('../domain/productionCalculationEngine.cjs');
const desktop = require('../../desktop/electron/productionCalculationEngine.cjs');

test('backend and Desktop export the same shared production metric primitives', () => {
  for (const name of [
    'DEFAULT_SETTINGS', 'asNumber', 'asInteger',
    'normalizeTrainingPercent', 'trainingFactor'
  ]) {
    assert.strictEqual(backend[name], shared[name], `backend.${name}`);
    assert.strictEqual(desktop[name], shared[name], `desktop.${name}`);
  }
});

test('numeric conversions retain legacy null and comma semantics', () => {
  assert.equal(shared.asNumber('1,234.5'), 1234.5);
  assert.equal(shared.asInteger('1,234.5'), 1235);
  assert.equal(shared.asNumber(''), null);
  assert.equal(shared.asNumber('invalid'), null);
  assert.equal(shared.asInteger(null), null);
});

test('training snapshots retain clamping and blank default behavior', () => {
  assert.equal(shared.normalizeTrainingPercent(''), 100);
  assert.equal(shared.normalizeTrainingPercent(null), 100);
  assert.equal(shared.normalizeTrainingPercent(125), 100);
  assert.equal(shared.normalizeTrainingPercent(-5), 0);
  assert.equal(shared.trainingFactor(65.5), 0.655);
});

test('metric settings are shared but backend and Desktop calculation engines remain distinct', () => {
  assert.equal(shared.DEFAULT_SETTINGS.actual_time_formula, 'DATABASE_SNAPSHOT');
  assert.equal(backend.calculateProductionMetrics === desktop.calculateProductionMetrics, false);
  assert.ok(Object.isFrozen(shared.DEFAULT_SETTINGS));
});

test('CAN defect aggregation normalizes process code without changing missing or zero semantics', () => {
  for (const code of ['CAN', 'can', ' Can ']) {
    assert.deepEqual(shared.commonHourlyNg({ defects: [{ quantity: '0.10' }, { quantity: '0.20' }] }, code), { allNg: 0.3, countedNg: 0.3, detailNg: 0.3 });
    assert.deepEqual(shared.commonHourlyNg({ tt_ng: 0 }, code), { allNg: 0, countedNg: 0 });
    assert.deepEqual(shared.commonHourlyNg({}, code), { allNg: null, countedNg: null });
  }
});

test('CAN engines preserve approved decimal quantities and reject invalid snapshots', () => {
  for (const engine of [backend, desktop]) {
    for (const identity of [{process_code:' can '}, {process_id:8}, {process_id:60002}]) {
      const report = {...identity, tt_ok:'1.25', tt_ng:'0.15', actual_output:'1.40', actual_time:2, standard_output:1};
      const metrics = engine.calculateProductionMetrics(report);
      assert.equal(metrics.ok, 1.25);
      assert.equal(metrics.allNg, 0.15);
      assert.equal(metrics.enteredOutput, 1.4);
      assert.equal(metrics.adjustedOutput, 1.4);
      assert.equal(engine.calculateProductionMetrics({...report, actual_output:'invalid'}).enteredOutput, null);
      assert.equal(engine.calculateProductionMetrics({...report, actual_output:0}).enteredOutput, 0);
    }
  }
});

test('missing NG and machine output remain unknown, while real zero remains zero', () => {
  const rates = require('../domain/productionRates.cjs');
  const ngRate = require('../domain/productionNgRate.cjs');
  for (const allNg of [null, undefined, NaN, -1]) assert.equal(ngRate.calculateProductionNgRate({formula:'NG_DIV_ENTERED_OUTPUT',enteredOutput:10,allNg}), null);
  assert.equal(ngRate.calculateProductionNgRate({formula:'NG_DIV_ENTERED_OUTPUT',enteredOutput:10,allNg:0}), 0);
  for (const counted_output of [null, 0]) {
    const result = rates.calculateProductionRates({adjustedOutput:5,enteredOutput:5,actualTime:2,standard:10,factor:1,hasMachinePerformance:true,machinePerformance:{counted_output,maximum_output:10},asNumber:shared.asNumber});
    assert.equal(result.achievement, counted_output);
  }
  for (const engine of [backend, desktop]) {
    const report = {process_code:'MAI',actual_output:10,tt_ok:10,tt_ng:null,actual_time:2};
    assert.equal(engine.calculateProductionMetrics(report,{ng_rate_formula:'NG_DIV_ENTERED_OUTPUT'}).ngRate,null);
    assert.equal(engine.calculateProductionMetrics({...report,tt_ng:0},{ng_rate_formula:'NG_DIV_ENTERED_OUTPUT'}).ngRate,0);
  }
});

test('CAN backend uses hourly plan without training or physical snapshot override', () => {
  const report = {process_code:'CAN',actual_output:'12.50',tt_ok:'12.50',tt_ng:0,actual_time:2,standard_output:10,training_percent_snapshot:50,machinePerformance:{machine_count:1,counted_output:100,maximum_output:200}};
  const result = backend.calculateProductionMetrics(report);
  assert.equal(result.adjustedOutput,12.5);
  assert.equal(result.plannedOutput,20);
  assert.equal(result.achievement,0.625);
  assert.equal(result.physicalOutput,100);
  assert.equal(result.physicalCapacity,200);
  assert.equal(backend.calculateProductionMetrics({...report,actual_output:null}).achievement,null);
  assert.equal(backend.calculateProductionMetrics({...report,actual_output:0}).achievement,0);
  assert.equal(backend.calculateProductionMetrics({...report,standard_output:0}).achievement,null);
});
test('legacy machine snapshot remains authoritative without explicit planned-output formula', () => {
  const result = backend.calculateProductionMetrics({process_code:'GC',actual_output:10,actual_time:2,standard_output:10,machinePerformance:{machine_count:1,counted_output:100,maximum_output:200}});
  assert.equal(result.adjustedOutput,100);
  assert.equal(result.plannedOutput,200);
  assert.equal(result.achievement,0.5);
});

test('EP backend preserves saved integer output and hourly plan independently of training', () => {
  for (const identity of [{process_code:' ep '},{process_id:7},{process_id:60003}]) {
    const row={...identity,actual_output:12,tt_ok:10,tt_ng:2,actual_time:2,standard_output:10,training_percent_snapshot:50,machinePerformance:{machine_count:1,counted_output:100,maximum_output:200}};
    const m=backend.calculateProductionMetrics(row);
    assert.equal(m.adjustedOutput,12); assert.equal(m.plannedOutput,20); assert.equal(m.achievement,0.6); assert.equal(m.physicalOutput,100);
    assert.equal(backend.calculateProductionMetrics({...row,actual_output:1.5}).enteredOutput,null);
    assert.equal(backend.calculateProductionMetrics({...row,actual_output:0}).achievement,0);
    assert.equal(backend.calculateProductionMetrics({...row,actual_output:null}).achievement,null);
  }
});

test('inspection uses saved productive hours and training-adjusted plan, not physical machine credit', () => {
  for (const identity of [{process_code:'K1'},{process_code:' k2 '},{process_id:4},{process_id:5}]) {
    const row={...identity,total_time:8,deduction_time:1,actual_time:2,actual_output:12,tt_ok:12,tt_ng:0,standard_output:10,training_percent_snapshot:50,machinePerformance:{machine_count:1,counted_output:999,maximum_output:999}};
    const m=backend.calculateProductionMetrics(row,{actual_time_formula:'WORKING_MINUS_DEDUCTION'});
    assert.equal(m.actualTime,2); assert.equal(m.adjustedOutput,12); assert.equal(m.plannedOutput,10); assert.equal(m.achievement,1.2);
    assert.equal(backend.calculateProductionMetrics({...row,training_percent_snapshot:0}).plannedOutput,0);
    assert.equal(backend.calculateProductionMetrics({...row,training_percent_snapshot:0}).achievement,null);
    assert.equal(backend.calculateProductionMetrics({...row,training_percent_snapshot:null}).plannedOutput,null);
  }
});

test('GC MACHINE worker line rejects fractional and unsafe whole-piece quantities', () => {
  const base = { machineLines: [{ machine_time_hours: 8, deduction_time_hours: 1,
    ok_quantity: 10, ng_quantity: 2, standard_output: 100 }] };
  const settings = { apply_training_percent: 0, ng_rate_formula: 'NG_DIV_OK_PLUS_NG' };
  const valid = shared.calculateGcMachineLineMetrics(base, settings, 100, 1, false);
  assert.equal(valid.enteredOutput, 12);
  assert.equal(valid.actualTime, 7);
  for (const field of ['ok_quantity', 'ng_quantity']) {
    for (const invalid of [1.5, -1, Number.MAX_SAFE_INTEGER + 1, 'invalid']) {
      const result = shared.calculateGcMachineLineMetrics({
        machineLines: [{ ...base.machineLines[0], [field]: invalid }]
      }, settings, 100, 1, false);
      assert.equal(result.enteredOutput, null, field + ':' + invalid);
      assert.equal(result.achievement, null, field + ':' + invalid);
    }
  }
});

test('GC MACHINE worker credit fails closed on malformed line and single-line fallback deductions', () => {
  const settings = { apply_training_percent: 0, ng_rate_formula: 'NG_DIV_OK_PLUS_NG' };
  const line = { machine_time_hours: 8, deduction_time_hours: 1,
    ok_quantity: 10, ng_quantity: 0, standard_output: 100 };
  const metric = report => shared.calculateGcMachineLineMetrics(report, settings, 100, 1, false);
  assert.equal(metric({ machineLines: [line] }).actualTime, 7);
  for (const malformed of [
    { machineLines: [{ ...line, deduction_time_hours: 'invalid' }] },
    { machineLines: [{ ...line, adjustment_minutes: -10 }] },
    { machineLines: [{ ...line, deductions_json: '[{"hours":-1}]' }] },
    { machineLines: [{ ...line, deduction_time_hours: 0 }], deductions: [{ hours: 'invalid' }] },
    { machineLines: [{ ...line, deduction_time_hours: 0 }], deduction_time: 'invalid' }
  ]) {
    const result = metric(malformed);
    assert.equal(result.actualTime, null);
    assert.equal(result.plannedOutput, null);
    assert.equal(result.achievement, null);
  }
});

test('GC MACHINE shared worker deduction uses canonical maximum, not detail-only override', () => {
  const settings = { apply_training_percent: 0, ng_rate_formula: 'NG_DIV_OK_PLUS_NG' };
  const base = { machine_time_hours: 8, deduction_time_hours: 2,
    deductions_json: '[{"hours":0.5}]', ok_quantity: 10, ng_quantity: 0, standard_output: 100 };
  const result = shared.calculateGcMachineLineMetrics({ machineLines: [base] }, settings, 100, 1, false);
  assert.equal(result.deductionTime, 2);
  assert.equal(result.actualTime, 6);
  assert.equal(result.plannedOutput, 600);
  const detailDominant = shared.calculateGcMachineLineMetrics({
    machineLines: [{ ...base, deduction_time_hours: 0.5, deductions_json: '[{"hours":1},{"hours":0.75}]' }]
  }, settings, 100, 1, false);
  assert.equal(detailDominant.deductionTime, 1.75);
  assert.equal(detailDominant.actualTime, 6.25);
});

test('GC MACHINE explicit line deductions take precedence over malformed unused parent details', () => {
  const settings = { apply_training_percent: 0, ng_rate_formula: 'NG_DIV_OK_PLUS_NG' };
  const result = shared.calculateGcMachineLineMetrics({
    deductions: [{ hours: 'invalid' }],
    machineLines: [{ machine_time_hours: 8, deduction_time_hours: 1,
      deductions_json: '[{"hours":0.5}]', ok_quantity: 10, ng_quantity: 0,
      standard_output: 100 }]
  }, settings, 100, 1, false);
  assert.equal(result.actualTime, 7);
  assert.equal(result.deductionTime, 1);
  assert.equal(result.plannedOutput, 700);
});

test('GC MACHINE rejects unsafe aggregate quantity across otherwise safe worker lines', () => {
  const settings = { apply_training_percent: 0, ng_rate_formula: 'NG_DIV_OK_PLUS_NG' };
  const line = { machine_time_hours: 8, deduction_time_hours: 0,
    standard_output: 100, ok_quantity: Number.MAX_SAFE_INTEGER, ng_quantity: 0 };
  for (const lines of [
    [{ ...line, ng_quantity: 1 }],
    [line, { ...line, ok_quantity: 1 }]
  ]) {
    const result = shared.calculateGcMachineLineMetrics({ machineLines: lines },
      settings, 100, 1, false);
    assert.equal(result.enteredOutput, null);
    assert.equal(result.adjustedOutput, null);
    assert.equal(result.achievement, null);
  }
});
