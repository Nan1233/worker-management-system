const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateProductionMetrics,
  normalizeTrainingPercent
} = require('../domain/productionCalculationEngine.cjs');

const DEFAULT = {
  apply_training_percent: 1,
  output_formula: 'ENTERED_X_TRAINING',
  output_per_hour_formula: 'ADJUSTED_OUTPUT_DIV_ACTUAL_TIME',
  achievement_formula: 'OUTPUT_PER_HOUR_DIV_STANDARD',
  ng_rate_formula: 'NG_DIV_OK_PLUS_NG',
  actual_time_formula: 'DATABASE_SNAPSHOT'
};

test('zero training stays zero across adjusted output, SP/h and achievement', () => {
  const metrics = calculateProductionMetrics({
    training_percent: 0,
    total_time: 8,
    actual_time: 7.5,
    deduction_time: 0.5,
    standard_output: 100,
    actual_output: 600,
    tt_ok: 590,
    tt_ng: 10
  }, DEFAULT);

  assert.equal(normalizeTrainingPercent(0), 0);
  assert.equal(metrics.trainingFactor, 0);
  assert.equal(metrics.adjustedOutput, 0);
  assert.equal(metrics.outputPerHour, 0);
  assert.equal(metrics.achievement, 0);
  assert.equal(metrics.ngRate, 10 / 600);
});

test('missing training defaults to 100 percent, not zero', () => {
  const metrics = calculateProductionMetrics({
    training_percent: null,
    actual_time: 2,
    standard_output: 100,
    actual_output: 180,
    tt_ok: 175,
    tt_ng: 5
  }, DEFAULT);

  assert.equal(metrics.trainingPercent, 100);
  assert.equal(metrics.adjustedOutput, 180);
  assert.equal(metrics.outputPerHour, 90);
  assert.equal(metrics.achievement, 0.9);
});

test('KQD is always counted as ordinary NG; legacy exclusion flags are ignored', () => {
  const report = {
    training_percent: 100,
    actual_time: 1,
    standard_output: 100,
    actual_output: null,
    tt_ok: 90,
    tt_ng: 10,
    defects: [
      { defect_type_code: 'KQD', quantity: 4 },
      { defect_type_code: 'RACH', quantity: 6 }
    ]
  };

  const calculate = (legacyFlag) => calculateProductionMetrics({
    ...report,
    exclude_kqd_from_tt: legacyFlag,
    exclude_kqd_from_tt_snapshot: legacyFlag
  }, {
    ...DEFAULT,
    output_formula: 'OK_PLUS_NG'
  });

  for (const legacyFlag of [0, 1]) {
    const metrics = calculate(legacyFlag);
    assert.equal(metrics.allNg, 10);
    assert.equal(metrics.countedNg, 10);
    assert.equal(metrics.adjustedOutput, 100);
    assert.equal(metrics.ngRate, 0.1);
    assert.equal(Object.hasOwn(metrics, 'excludedKqd'), false);
  }
});

test('actual time formula supports working minus deduction and machine line sum', () => {
  const base = {
    training_percent: 100,
    total_time: 8,
    deduction_time: 1.5,
    actual_time: 8,
    actual_output: 650,
    standard_output: 100,
    tt_ok: 650,
    tt_ng: 0,
    machineLines: [{ hours: 2 }, { hours: 3.25 }]
  };

  const workMinus = calculateProductionMetrics(base, { ...DEFAULT, actual_time_formula: 'WORKING_MINUS_DEDUCTION' });
  const machineSum = calculateProductionMetrics(base, { ...DEFAULT, actual_time_formula: 'MACHINE_LINES_SUM' });
  assert.equal(workMinus.actualTime, 6.5);
  assert.equal(machineSum.actualTime, 5.25);
});

test('machine performance snapshot remains authoritative for multi-machine reports', () => {
  const metrics = calculateProductionMetrics({
    training_percent: 50,
    actual_time: 2.5,
    actual_output: 999,
    standard_output: 100,
    tt_ok: 200,
    tt_ng: 10,
    machinePerformance: {
      machine_count: 2,
      counted_output: 230,
      maximum_output: 250
    }
  }, DEFAULT);

  assert.equal(metrics.hasMachinePerformance, true);
  assert.equal(metrics.adjustedOutput, 230);
  assert.equal(metrics.plannedOutput, 250);
  assert.equal(metrics.achievement, 0.92);
});

test('XLBV backend saved operational metrics preserve unavailable plan',()=>{
 for(const engine of [calculateProductionMetrics])for(const identity of [{process_code:'XLBV'},{process_id:6},{process_id:60004}]){
 const row={...identity,total_time:3,actual_time:2,deduction_time:1,tt_ok:10,tt_ng:2,actual_output:12,standard_output:100,training_percent_snapshot:50,machinePerformance:{machine_count:1,counted_output:999,maximum_output:999}};
 const m=engine(row);assert.deepEqual([m.workingTime,m.actualTime,m.deductionTime,m.ok,m.allNg,m.adjustedOutput,m.plannedOutput,m.achievement,m.outputPerHour,m.ngRate],[3,2,1,10,2,12,null,null,6,2/12]);
 assert.equal(engine({...row,actual_output:0,tt_ok:0,tt_ng:0}).adjustedOutput,0);
 const invalid=engine({...row,actual_output:null,tt_ok:1.25,tt_ng:null,actual_time:null});assert.deepEqual([invalid.adjustedOutput,invalid.ok,invalid.allNg,invalid.actualTime,invalid.outputPerHour],[null,null,null,null,null]);
 }
});

test('MAI DO worker-only plan uses historical standard and training once', () => {
  for (const identity of [{process_code:'MAI'},{process_code:'DO'},{process_id:2},{process_id:3},{process_id:60001}]) {
    const row={...identity,actual_time:3,standard_output:100,actual_output:75,tt_ok:70,tt_ng:5,training_percent:100};
    for (const [training,plan,achievement] of [[0,0,null],[50,150,0.5],[100,300,0.25],[null,null,null]]) {
      const m=calculateProductionMetrics({...row,training_percent_snapshot:training});
      assert.equal(m.adjustedOutput,75); assert.equal(m.plannedOutput,plan); assert.equal(m.achievement,achievement);
    }
    assert.equal(calculateProductionMetrics({...row,actual_output:0}).achievement,0);
    assert.equal(calculateProductionMetrics({...row,standard_output:null}).plannedOutput,null);
    assert.equal(calculateProductionMetrics({...row,actual_output:null,tt_ok:null,tt_ng:null}).achievement,null);
    for (const count of [1,2]) {
      const m=calculateProductionMetrics({...row,training_percent_snapshot:50,machinePerformance:{machine_count:count,counted_output:75,maximum_output:count*200}});
      assert.equal(m.adjustedOutput,75); assert.equal(m.plannedOutput,count*200); assert.equal(m.achievement,75/(count*200));
    }
  }
});

test('MAI DO explicit worker plan separates machine capacity and applies training once', () => {
  for (const process_code of ['MAI','DO']) {
    const row={process_code,actual_time:3,standard_output:100,actual_output:75,tt_ok:70,tt_ng:5,machinePerformance:{machine_count:2,counted_output:230,maximum_output:400}};
    const settings={...DEFAULT,achievement_formula:'OUTPUT_DIV_PLANNED_OUTPUT'};
    for (const [training,plan,achievement] of [[0,0,null],[50,150,0.5],[100,300,0.25],[null,null,null]]) {
      const m=calculateProductionMetrics({...row,training_percent_snapshot:training},settings);
      assert.equal(m.adjustedOutput,75); assert.equal(m.plannedOutput,plan); assert.equal(m.achievement,achievement);
      assert.equal(m.physicalOutput,230); assert.equal(m.physicalCapacity,400);
    }
    assert.equal(calculateProductionMetrics(row,settings).trainingPercent,100);
    assert.equal(calculateProductionMetrics({...row,training_percent:50},settings).achievement,0.5);
    assert.equal(calculateProductionMetrics({...row,training_percent:50,training_percent_snapshot:null},settings).achievement,null);
    assert.equal(calculateProductionMetrics({...row,training_percent_snapshot:null},DEFAULT).achievement,230/400);
  }
});

test('SX3 backend preserves saved operational metrics without score or machine override', () => {
  for (const identity of [{process_code:'SX3'},{process_id:9},{process_id:60005}]) {
    const row={...identity,total_time:3,deduction_time:1,actual_time:2,standard_output:100,actual_output:40,tt_ok:38,tt_ng:2,training_percent_snapshot:100,machinePerformance:{machine_count:2,counted_output:999,maximum_output:999}};
    for (const [training,plan,ratio] of [[0,0,null],[50,100,.4],[100,200,.2],[null,null,null],[101,null,null]]) {
      const m=calculateProductionMetrics({...row,training_percent_snapshot:training});
      assert.equal(m.adjustedOutput,40); assert.equal(m.plannedOutput,plan); assert.equal(m.achievement,ratio); assert.equal(m.score,null); assert.equal(m.ngRate,.05); assert.equal(m.physicalCapacity,null); assert.equal(m.physicalOutput,null);
    }
    for (const output of [null,1.5,-1]) { const m=calculateProductionMetrics({...row,actual_output:output}); assert.equal(m.adjustedOutput,null); assert.equal(m.plannedOutput,null); assert.equal(m.achievement,null); }
    assert.equal(calculateProductionMetrics({...row,actual_output:0}).achievement,0);
    assert.equal(calculateProductionMetrics({...row,tt_ng:null}).ngRate,null);
    assert.equal(calculateProductionMetrics({...row,tt_ng:0}).ngRate,0);
    assert.equal(calculateProductionMetrics({...row,actual_time:null}).plannedOutput,null);
    assert.equal(calculateProductionMetrics({...row,standard_output:0}).achievement,null);
  }
});

test('CVK retains labor snapshots without manufacturing metrics', () => {
  for (const identity of [{process_code:' cvk '},{process_id:30002},{process_id:60006}]) {
    const row={...identity,total_time:8,actual_time:7.5,deduction_time:.5,standard_output:0,actual_output:0,tt_ok:0,tt_ng:0,training_percent_snapshot:50,machinePerformance:{machine_count:2,counted_output:999,maximum_output:999}};
    const m=calculateProductionMetrics(row,{...DEFAULT,actual_time_formula:'MACHINE_LINES_SUM'});
    assert.deepEqual([m.workingTime,m.actualTime,m.deductionTime,m.standard,m.enteredOutput,m.adjustedOutput,m.ok,m.allNg],[8,7.5,.5,0,0,0,0,0]);
    for (const key of ['plannedOutput','achievement','score','ngRate','outputPerHour','physicalOutput','physicalCapacity']) assert.equal(m[key],null);
    assert.equal(m.hasMachinePerformance,false);
    assert.equal(m.trainingFactor,.5);
    assert.equal(calculateProductionMetrics({...row,training_percent_snapshot:0}).trainingFactor,0);
    assert.equal(calculateProductionMetrics({...row,training_percent_snapshot:null}).trainingFactor,null);
    const missing=calculateProductionMetrics({...row,actual_time:null,actual_output:null,tt_ok:null,tt_ng:null,standard_output:null});
    for (const key of ['actualTime','enteredOutput','adjustedOutput','ok','allNg','standard']) assert.equal(missing[key],null);
    assert.equal(calculateProductionMetrics({...row,actual_output:10}).adjustedOutput,null);
  }
});

test('physical snapshots remain report-local and distinct from counted output in both modes',()=>{
 const row={process_code:'MAI',actual_time:2,standard_output:100,actual_output:80,training_percent_snapshot:50,machinePerformance:{machine_count:2,physical_output:120,counted_output:80,maximum_output:200}};
 for(const achievement_formula of ['OUTPUT_PER_HOUR_DIV_STANDARD','OUTPUT_DIV_PLANNED_OUTPUT']){
  const settings={...DEFAULT,achievement_formula};
  const m=calculateProductionMetrics(row,settings);
  assert.equal(m.physicalOutput,120);assert.equal(m.physicalCapacity,200);
  for(const value of [null,0]){
   const n=calculateProductionMetrics({...row,machinePerformance:{...row.machinePerformance,physical_output:value,maximum_output:value}},settings);
   assert.equal(n.physicalOutput,value);assert.equal(n.physicalCapacity,value);
  }
 }
});

test('explicit K2 reads counted NG without discarding excluded detail or changing legacy K1',()=>{
 const row={process_id:5,total_time:5,actual_time:4,deduction_time:2,tt_ok:185,tt_ng:15,actual_output:200,standard_output:100,training_percent_snapshot:100,defects:[{defect_name:'Tái đi CVN',quantity:8},{defect_name:'KQD',quantity:4},{defect_name:'Normal',quantity:15}]};
 for(const extra_data of [{k2_shortage_hours:1},'{"k2_shortage_hours":0}']){
  const m=calculateProductionMetrics({...row,extra_data});assert.equal(m.allNg,15);assert.equal(m.countedNg,15);assert.equal(m.actualTime,4);assert.equal(m.achievement,.5);
  assert.equal(calculateProductionMetrics({...row,extra_data,tt_ng:null}).allNg,null);
  assert.equal(calculateProductionMetrics({...row,extra_data,tt_ng:0}).allNg,0);
 }
 assert.equal(calculateProductionMetrics({...row,extra_data:{}}).allNg,27);
 assert.equal(calculateProductionMetrics({...row,process_id:4,extra_data:{k2_shortage_hours:1}}).allNg,27);
 assert.equal(calculateProductionMetrics({...row,extra_data:{k2_shortage_hours:null}}).allNg,null);
});
