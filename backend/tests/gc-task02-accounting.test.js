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
    output_formula: 'ENTERED_OUTPUT',
    output_per_hour_formula: 'ENTERED_OUTPUT_DIV_ACTUAL_TIME',
    achievement_formula: 'OUTPUT_DIV_PLANNED_OUTPUT'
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
  assert.equal(metrics.achievement, 1);
});

test('GC PRODUCT policy keeps worker plan, physical capacity, output rate and achievement distinct', () => {
  for (const [training, expectedPlan] of [[50, 200], [80, 320], [100, 400]]) {
    const metrics = calculateProductionMetrics({
      total_time: 5, deduction_time: 1, actual_time: 4, standard_output: 100,
      training_percent_snapshot: training, actual_output: 200, tt_ok: 185,
      defects: [{ defect_code: 'KQD', quantity: 5 }, { defect_code: 'BAVIA', quantity: 10 }],
      machinePerformance: { machine_count: 1, counted_output: 400, maximum_output: 400 }
    }, {
      actual_time_formula: 'WORKING_MINUS_DEDUCTION', output_formula: 'ENTERED_OUTPUT',
      output_per_hour_formula: 'ENTERED_OUTPUT_DIV_ACTUAL_TIME',
      achievement_formula: 'OUTPUT_DIV_PLANNED_OUTPUT'
    });
    assert.equal(metrics.plannedOutput, expectedPlan);
    assert.equal(metrics.adjustedOutput, 200);
    assert.equal(metrics.outputPerHour, 50);
    assert.equal(metrics.physicalCapacity, 400);
    assert.equal(metrics.physicalOutput, 400);
    assert.equal(metrics.achievement, 200 / expectedPlan);
  }
  const zeroPlan = calculateProductionMetrics({ total_time: 0, actual_time: 0, standard_output: 100,
    training_percent_snapshot: 50, actual_output: 20 }, { achievement_formula: 'OUTPUT_DIV_PLANNED_OUTPUT' });
  assert.equal(zeroPlan.plannedOutput, 0);
  assert.equal(zeroPlan.achievement, null);
  const noStandard = calculateProductionMetrics({ total_time: 4, actual_time: 4,
    training_percent_snapshot: 50, actual_output: 20 }, { achievement_formula: 'OUTPUT_DIV_PLANNED_OUTPUT' });
  assert.equal(noStandard.plannedOutput, null);
  assert.equal(noStandard.achievement, null);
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

// Compatibility contract: the old mandatory column is explicit on create,
 // not a schema default or a resurrected KQD exclusion rule.
test('physical event new snapshot includes KQD and is explicitly bound; edits retain historical flags', () => {
  const fs=require('node:fs'),path=require('node:path');
  for(const legacyFlag of [null,0,1]){
    const physical=calculateEventPhysical({physicalOkQuantity:90,defects:[{defect_code:'KQD',quantity:7},{defect_code:'BAVIA',quantity:3}],machineTimeHours:8,standardOutput:100,excludeKqdFromTt:legacyFlag});
    assert.deepEqual([physical.physicalNgQuantity,physical.physicalCountedOutput,physical.physicalTotalOutput,physical.excludeKqdFromTtSnapshot,physical.maximumOutput],[10,100,100,0,800]);
  }
  const source=fs.readFileSync(path.join(__dirname,'../services/machineProductionEventService.js'),'utf8');
  const insert=source.slice(source.indexOf('INSERT INTO machine_production_events'),source.indexOf('if(Number(ctx.process.id)===1 && explicitPhysicalDeduction(data))'));
  assert.match(insert,/standard_source,exclude_kqd_from_tt_snapshot,status/);
  assert.match(insert,/calc\.excludeKqdFromTtSnapshot,Number\(actor\.id\),Number\(actor\.id\)/);
  const columns=insert.match(/\((process_id,[\s\S]*?)\)\s*VALUES/)[1].split(',');
  const values=insert.match(/VALUES\(([^)]*)\)/)[1].split(',');
  assert.equal(columns.length,values.length);
  assert.equal(values.filter(v=>v.trim()==='?').length,19);
  const edit=source.slice(source.indexOf('async function updateEvent('),source.indexOf('async function linkParticipants('));
  assert.doesNotMatch(edit,/exclude_kqd_from_tt_snapshot\s*=/);
  const ddl=fs.readFileSync(path.join(__dirname,'../database/KTC_FULL_DATABASE_CANONICAL_20260817.sql'),'utf8');
  const table=ddl.slice(ddl.indexOf('CREATE TABLE IF NOT EXISTS machine_production_events ('),ddl.indexOf('CREATE TABLE IF NOT EXISTS machine_production_event_defects ('));
  assert.match(table,/exclude_kqd_from_tt_snapshot TINYINT\(1\) NOT NULL,/);
  const integration=fs.readFileSync(path.join(__dirname,'integration/gc-task02.http.test.js'),'utf8');
  assert.doesNotMatch(integration,/ALTER COLUMN exclude_kqd_from_tt_snapshot SET DEFAULT/i);
  console.log('TASK17_E2E01_PHYSICAL_SNAPSHOT_CONTRACT_PASS');
});

// Release the pool initialized by transitively loaded services in this test process.
test.after(async () => { await require('../config/db').closePool(); });
