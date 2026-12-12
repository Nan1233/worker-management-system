const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../electron/productionCalculationEngine.cjs');

// Regression: 7d2fe072 deleted normalizeCode while calculateProductionMetrics
// still called it, so every Desktop metric computation threw ReferenceError.
test('calculateProductionMetrics runs for ordinary reports (no ReferenceError)', () => {
  const metrics = engine.calculateProductionMetrics({
    process_code: 'CAN', operation_mode: 'MANUAL', total_time: 8, deduction_time: 0, actual_time: 8,
    tt_ok: 100, tt_ng: 5, actual_output: 105, standard_output: 10, training_percent_snapshot: 100,
    defects: [{ defect_code: 'KQD', quantity: 3 }, { defect_code: 'BAVIA', quantity: 2 }]
  });
  assert.ok(metrics && typeof metrics === 'object');
});

test('process and operation codes are compared case-insensitively for the GC machine branch', () => {
  const line = { machine_time_hours: 4, deduction_time_hours: 0, ok_quantity: 80, ng_quantity: 0, standard_output: 20, defects: [] };
  const upper = engine.calculateProductionMetrics({ process_code: 'GC', operation_mode: 'MACHINE', training_percent_snapshot: 100, machineLines: [line] });
  const lower = engine.calculateProductionMetrics({ process_code: ' gc ', operation_mode: 'machine', training_percent_snapshot: 100, machineLines: [line] });
  assert.deepEqual(lower, upper);
});

test('KQD is ordinary NG in Desktop metrics; a legacy exclude flag has no effect', () => {
  const base = {
    process_code: 'CAN', operation_mode: 'MANUAL', total_time: 8, deduction_time: 0, actual_time: 8,
    tt_ok: 100, tt_ng: 5, actual_output: 105, standard_output: 10, training_percent_snapshot: 100,
    defects: [{ defect_code: 'KQD', quantity: 3 }, { defect_code: 'BAVIA', quantity: 2 }]
  };
  const plain = engine.calculateProductionMetrics(base);
  const flagged = engine.calculateProductionMetrics({ ...base, exclude_kqd_from_tt_snapshot: 1, exclude_kqd_from_tt: 1 });
  assert.deepEqual(flagged, plain);
  assert.equal(engine.calculateNg(base).countedNg, 5, 'KQD 3 + BAVIA 2 are all counted');
  assert.equal(engine.calculateNg(base).allNg, 5);
});

test('Desktop K2 explicit uses V-F, historical training and counted NG, legacy is unchanged',()=>{
 const defects=[{defect_name:'Tái đi CVN',quantity:8},{defect_name:'KQD',quantity:4},{defect_name:'THIẾU LIỆU',quantity:5},{defect_name:'CHỜ XLBV',quantity:10}];
 const base={process_code:'K2',total_time:5,actual_time:4,deduction_time:2,standard_output:100,training_percent_snapshot:50,training_percent:100,tt_ok:185,tt_ng:15,actual_output:200,defects,extra_data:{k2_shortage_hours:1}};
 const m=engine.calculateProductionMetrics(base);
 assert.deepEqual([m.workingTime,m.actualTime,m.deductionTime,m.plannedOutput,m.countedNg,m.detailNg,m.adjustedOutput,m.achievement],[5,4,2,200,15,27,200,1]);
 assert.equal(engine.calculateProductionMetrics({...base,total_time:4,extra_data:{k2_shortage_hours:0}}).actualTime,4);
 assert.throws(()=>engine.calculateProductionMetrics({...base,actual_time:3}),/V-F/);
 for(const process_code of ['K1','K2']) assert.equal(engine.calculateProductionMetrics({...base,process_code,extra_data:{},tt_ng:27}).countedNg,27);
});

test('CAN approved quantity snapshots retain kg hundredths without changing other process precision',()=>{
 const base={process_code:'CAN',tt_ok:12.35,tt_ng:.15,actual_output:12.50,actual_time:2,total_time:2,deduction_time:0,standard_output:10,training_percent_snapshot:100,defects:[{quantity:.15}]};
 const m=engine.calculateProductionMetrics(base);assert.deepEqual([m.ok,m.allNg,m.detailNg,m.adjustedOutput],[12.35,.15,.15,12.5]);
});
