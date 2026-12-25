'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGcMonthlyScoreSummaries, buildGcMachineMonthlySummaries } = require('../services/gcMonthlyScoreSummary');

const base = {
  worker_id: 9001,
  worker_code: 'SYNTHETIC',
  process_code: 'GC',
  status: 'approved',
  work_date: '2026-12-09',
  standard_output: 100,
  actual_time: 4,
  training_percent_snapshot: 50,
  actual_output: 200,
  tt_ok: 185,
  tt_ng: 15,
};

test('GC PRODUCT monthly summary matches workbook golden case: 200/200 gives 100% and 25 points', () => {
  const [summary] = buildGcMonthlyScoreSummaries([base]);
  assert.equal(summary.planned_output, 200);
  assert.equal(summary.actual_output, 200);
  assert.equal(summary.percent, 100);
  assert.equal(summary.score, 25);
});

test('KQD remains part of the actual NG/TT total and is not removed from credited output', () => {
  const [summary] = buildGcMonthlyScoreSummaries([{ ...base, actual_output: null, kqd_tuot: 5 }]);
  assert.equal(summary.actual_output, 200);
  assert.equal(summary.percent, 100);
  assert.equal(summary.score, 25);
});

test('GC monthly score aggregates TT and training-adjusted KH before calculating the ratio', () => {
  const [summary] = buildGcMonthlyScoreSummaries([
    { ...base, actual_output: 100, actual_time: 2 },
    { ...base, work_date: '2026-12-20', actual_output: 100, actual_time: 2 },
    { ...base, work_date: '2026-11-30', actual_output: 900 },
    { ...base, status: 'pending', actual_output: 999 },
  ]);
  assert.equal(summary.report_count, 2);
  assert.equal(summary.actual_output, 200);
  assert.equal(summary.planned_output, 200);
  assert.equal(summary.percent, 100);
  assert.equal(summary.score, 25);
});

test('missing training snapshot or untrained plan basis leaves the score unavailable', () => {
  for (const changes of [{ training_percent_snapshot: null }, { standard_output: null }, { actual_time: null }]) {
    const [summary] = buildGcMonthlyScoreSummaries([{ ...base, ...changes }]);
    assert.equal(summary.percent, null);
    assert.equal(summary.score, null);
  }
});

test('zero adjusted plan has no achievement or points; other processes are excluded', () => {
  const summary = buildGcMonthlyScoreSummaries([
    { ...base, training_percent_snapshot: 0 },
    { ...base, process_code: 'MAI' },
  ]);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].planned_output, 0);
  assert.equal(summary[0].percent, null);
  assert.equal(summary[0].score, null);
});

test('GC score follows every workbook achievement threshold boundary', () => {
  const cases = [
    [0.79, 0], [0.8, 10], [0.85, 10], [0.851, 15],
    [0.9, 15], [0.901, 20], [0.95, 20], [0.951, 25],
    [1, 25], [1.01, 30],
  ];
  for (const [achievement, expected] of cases) {
    const [summary] = buildGcMonthlyScoreSummaries([{
      ...base,
      standard_output: 100,
      actual_time: 100,
      training_percent_snapshot: 100,
      actual_output: 10000 * achievement,
    }]);
    assert.equal(summary.score, expected, `${achievement * 100}%`);
  }
});

test('GC monthly counts unique approved report IDs while retaining separate runs',()=>{
 const r={...base,id:101};
 const [summary]=buildGcMonthlyScoreSummaries([r,{...r},{...r,id:102,status:'deleted'},{...r,id:103}]);
 assert.deepEqual([summary.report_count,summary.actual_output,summary.planned_output,summary.percent,summary.score],[2,400,400,100,25]);
});

test('shared GC event is counted once while worker hours and deductions remain per person', () => {
  const reports = [
    {
      ...base, id: 201, worker_id: 9001, worker_code: 'W1', operation_mode: 'MACHINE', actual_time: 3,
      worker_participation_hours: 4, worker_deduction_snapshot: 1,
      machineLines: [{ id: 1, machine_event_id: 7, machine_time_hours: 4, deductions_json: '[]' }],
    },
    {
      ...base, id: 202, worker_id: 9002, worker_code: 'W2', operation_mode: 'MACHINE', actual_time: 2,
      worker_participation_hours: 4, worker_deduction_snapshot: 2,
      machineLines: [{ id: 2, machine_event_id: 7, machine_time_hours: 4, deductions_json: '[]' }],
    },
  ];
  const workers = buildGcMonthlyScoreSummaries(reports);
  assert.deepEqual(workers.map((worker) => [
    worker.worker_id, worker.worker_hours, worker.worker_deduction_hours, worker.planned_output,
  ]), [[9001, 4, 1, 150], [9002, 4, 2, 100]]);

  const [machine] = buildGcMachineMonthlySummaries(reports, new Map([
    [7, { id: 7, machine_time_hours: 8, physical_deduction_hours: 0.5 }],
  ]));
  assert.deepEqual([
    machine.machine_hours, machine.machine_deduction_hours, machine.net_machine_hours,
  ], [8, 0.5, 7.5]);
});

test('GC monthly worker and machine snapshots retain explicit NULL and zero', () => {
  const reports = [
    { ...base, id: 301, worker_participation_hours: 0, worker_deduction_snapshot: 0, actual_time: 0,
      training_percent_snapshot: 0, operation_mode: 'MACHINE',
      machineLines: [{ id: 3, machine_event_id: 8, machine_time_hours: 0, deductions_json: '[]' }] },
    { ...base, id: 302, worker_id: 9002, worker_participation_hours: null,
      worker_deduction_snapshot: null, actual_time: null, training_percent_snapshot: null,
      operation_mode: 'MACHINE',
      machineLines: [{ id: 4, machine_event_id: 9, machine_time_hours: 2, deductions_json: '[]' }] },
  ];
  const workers = buildGcMonthlyScoreSummaries(reports);
  assert.equal(workers.find((worker) => worker.worker_id === 9001).worker_hours, 0);
  assert.equal(workers.find((worker) => worker.worker_id === 9001).worker_deduction_hours, 0);
  assert.equal(workers.find((worker) => worker.worker_id === 9001).planned_output, 0);
  assert.equal(workers.find((worker) => worker.worker_id === 9002).worker_hours, null);
  assert.equal(workers.find((worker) => worker.worker_id === 9002).worker_deduction_hours, null);
  assert.equal(workers.find((worker) => worker.worker_id === 9002).planned_output, null);

  const [machine] = buildGcMachineMonthlySummaries(reports, new Map([
    [8, { id: 8, machine_time_hours: 0, physical_deduction_hours: 0 }],
  ]));
  assert.equal(machine.machine_hours, null);
  assert.equal(machine.machine_deduction_hours, null);
  assert.equal(machine.net_machine_hours, null);
});

test('GC monthly known actual and plan totals remain independent when achievement is unavailable',()=>{
 const pick=rows=>{const [r]=buildGcMonthlyScoreSummaries(rows);return [r.actual_output,r.planned_output,r.percent,r.score];};
 const a={...base,id:901,actual_output:65,actual_time:null,worker_participation_hours:4,worker_deduction_snapshot:null,training_percent_snapshot:100};
 const b={...base,id:902,actual_output:80,actual_time:2,training_percent_snapshot:50};
 assert.deepEqual(pick([a]),[65,null,null,null]);
 assert.deepEqual(pick([a,b]),[145,null,null,null]);
 assert.deepEqual(pick([{...a,actual_output:0}]),[0,null,null,null]);
 assert.deepEqual(pick([{...b,actual_output:null,tt_ok:null,tt_ng:null,tt:null}]),[null,100,null,null]);
 assert.deepEqual(pick([{...b,actual_output:-1}]),[null,100,null,null]);
 assert.deepEqual(pick([{...b,actual_output:0,training_percent_snapshot:0}]),[0,0,null,null]);
 assert.deepEqual(pick([b]),[80,100,80,10]);
 console.log('TASK17_GC_INDEPENDENT_MONTHLY_FACTS_PASS');
});

test('monthly net hours cannot conceal an invalid physical event',()=>{
 const rows=[{...base,id:1,operation_mode:'MACHINE',machineLines:[{machine_event_id:7}]},{...base,id:2,operation_mode:'MACHINE',machineLines:[{machine_event_id:8}]}];
 const events=new Map([[7,{machine_time_hours:2,physical_deduction_hours:3}],[8,{machine_time_hours:8,physical_deduction_hours:0}]]);
 const [summary]=buildGcMachineMonthlySummaries(rows,events);
 assert.equal(summary.net_machine_hours,null);
});

test('shared event loader and dashboard monthly accounting preserve identities and independent snapshots', async () => {
  const {loadGcMonthlyMachineAccounting}=require('../services/gcMonthlyAccountingData');
  const rows=[
    {...base,id:201,worker_id:9001,operation_mode:'MACHINE',actual_time:3,worker_participation_hours:4,worker_deduction_snapshot:1},
    {...base,id:202,worker_id:9002,operation_mode:'MACHINE',actual_time:2,worker_participation_hours:4,worker_deduction_snapshot:2},
    {...base,id:203,process_code:'MAI',operation_mode:'MACHINE'},
    {...base,id:204,status:'pending',operation_mode:'MACHINE'},
  ];
  const db={promise:()=>({query:async(sql,params)=>{
    assert.deepEqual(params,[201,202]);
    assert.match(sql,/LEFT JOIN machine_production_events pe ON pe.id=ml.machine_event_id AND pe.status='approved'/);
    return [[201,202].map((id,i)=>({id:i+1,report_id:id,machine_event_id:7,machine_time_hours:4,accounting_event_id:7,accounting_event_hours:8,accounting_event_deduction_hours:0.5}))];
  }})};
  const {gcMachineReports,machineEventsById}=await loadGcMonthlyMachineAccounting(db,rows);
  assert.equal(gcMachineReports.length,2);
  assert.equal(machineEventsById.size,1);
  assert.deepEqual(buildGcMonthlyScoreSummaries(rows).map(x=>[x.planned_output,x.worker_hours,x.worker_deduction_hours]),[[150,4,1],[100,4,2]]);
  const [m]=buildGcMachineMonthlySummaries([...gcMachineReports,gcMachineReports[0]],machineEventsById);
  assert.deepEqual([m.machine_hours,m.machine_deduction_hours,m.net_machine_hours],[8,0.5,7.5]);
});


test('manager monthly response attaches scoped GC physical summary independently',()=>{
 const source=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../controllers/managerApprovedReportsController.js'),'utf8');
 assert.ok(source.includes('await loadGcMonthlyMachineAccounting(db, savedRows)'));
 assert.ok(source.indexOf('await loadGcMonthlyMachineAccounting(db, savedRows)') < source.indexOf('buildGcMonthlyScoreSummaries(savedRows)'));
 assert.ok(source.includes('buildGcMachineMonthlySummaries(gcMachineReports, machineEventsById)'));
 assert.ok(source.includes('gc_machine_monthly_summary: gcMachineSummaries'));
});

test('missing approved event is not replaced by participant machine duration',async()=>{
 const {loadGcMonthlyMachineAccounting}=require('../services/gcMonthlyAccountingData');
 const rows=[{...base,id:1,operation_mode:'MACHINE'}];
 const db={promise:()=>({query:async()=>[[{report_id:1,machine_event_id:7,machine_time_hours:8,accounting_event_id:null}]]})};
 const {gcMachineReports,machineEventsById}=await loadGcMonthlyMachineAccounting(db,rows);
 assert.equal(machineEventsById.size,0);
 assert.equal(buildGcMachineMonthlySummaries(gcMachineReports,machineEventsById)[0].net_machine_hours,null);
});


test('manager GC monthly worker score uses saved report facts rather than machine-line projections',()=>{
 const source=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../controllers/managerApprovedReportsController.js'),'utf8');
 assert.ok(source.includes('buildGcMonthlyScoreSummaries(savedRows)'));
 assert.ok(source.includes('gc_monthly_summary: gcWorkerSummaries'));
 assert.ok(source.includes('actual_time: row.sx3_saved_actual_time, standard_output: row.sx3_saved_standard_output'));
});


test('dashboard exposes scoped GC monthly facts independently of attendance-group KPIs',()=>{
 const source=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../controllers/dashboardController.js'),'utf8');
 assert.ok(source.includes('payload.data.gc_monthly_summary=buildGcMonthlyScoreSummaries(gcRows)'));
 assert.ok(source.includes('payload.data.gc_machine_monthly_summary=buildGcMachineMonthlySummaries(gcMachineReports,machineEventsById)'));
 assert.ok(source.includes('loadGcMonthlyMachineAccounting(db,gcRows)'));
 assert.ok(source.includes('gcWorkerHoursAggregateSql()'));
});


test('dashboard GC selected-process KPI uses monthly output and plan',()=>{
 const source=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../controllers/dashboardController.js'),'utf8');
 assert.ok(source.includes("item.actual_output=sumGc(months,'actual_output')"));
 assert.ok(source.includes("item.planned_output=sumGc(months,'planned_output')"));
 assert.ok(source.includes('item.score=months.length===1?months[0].score:null'));
});


test('GC monthly facts isolate workers and calendar months and exclude pending reports',()=>{
 const row={id:91001,worker_id:11,worker_code:'0011',process_code:'GC',status:'approved',work_date:'2026-11-30',actual_time:2,standard_output:100,training_percent_snapshot:50,actual_output:100};
 const result=buildGcMonthlyScoreSummaries([row,{...row,id:91002,work_date:'2026-12-01',actual_output:50},{...row,id:91003,worker_id:12,worker_code:'0012',actual_output:200},{...row,id:91004,status:'pending',actual_output:999},row]);
 assert.equal(result.length,3);
 const nov=result.find(r=>r.worker_id===11&&r.year_month==='2026-11');
 const dec=result.find(r=>r.worker_id===11&&r.year_month==='2026-12');
 const other=result.find(r=>r.worker_id===12);
 assert.equal(nov.report_count,1);
 assert.equal(nov.actual_output,100);
 assert.equal(nov.planned_output,100);
 assert.equal(nov.percent,100);
 assert.equal(dec.percent,50);
 assert.equal(other.percent,200);
});

test('GC unknown training in one approved report preserves actual but invalidates monthly plan',()=>{
 const row={id:92001,worker_id:11,process_code:'GC',status:'approved',work_date:'2026-12-01',actual_time:2,standard_output:100,training_percent_snapshot:50,actual_output:100};
 const [result]=buildGcMonthlyScoreSummaries([row,{...row,id:92002,training_percent_snapshot:null,actual_output:25}]);
 assert.equal(result.actual_output,125);
 assert.equal(result.planned_output,null);
 assert.equal(result.percent,null);
 assert.equal(result.score,null);
});


test('GC dashboard monthly score does not overwrite machine-line-aware planned minutes with parent report hours',()=>{
 const source=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../controllers/dashboardController.js'),'utf8');
 assert.ok(!source.includes("sumGc(scoped,'actual_time')"));
 assert.ok(source.includes('Preserve the existing machine-line-aware planned minutes projection'));
});


test('GC zeroed MACHINE parent reads credited line output without inventing a plan',()=>{
 const [summary]=buildGcMonthlyScoreSummaries([{...base,operation_mode:'MACHINE',actual_time:0,actual_output:0,machineLines:[{ok_quantity:90,ng_quantity:10},{ok_quantity:45,ng_quantity:5}]}]);
 assert.equal(summary.actual_output,150);
 assert.equal(summary.planned_output,null);
 assert.equal(summary.score,null);
});


test('GC zeroed MACHINE parent computes explicit line plans with per-line rounding',()=>{
 const [summary]=buildGcMonthlyScoreSummaries([{...base,operation_mode:'MACHINE',actual_time:0,actual_output:0,machineLines:[{ok_quantity:90,ng_quantity:10,machine_time_hours:2,standard_output:100,deduction_time_hours:0},{ok_quantity:45,ng_quantity:5,machine_time_hours:1.01,standard_output:100,deduction_time_hours:0}]}]);
 assert.equal(summary.actual_output,150);
 assert.equal(summary.planned_output,151);
});


test('GC zeroed MACHINE parent uses explicit deduction details and rejects malformed details',()=>{
 const row={...base,operation_mode:'MACHINE',actual_time:0,actual_output:0,machineLines:[{ok_quantity:90,ng_quantity:10,machine_time_hours:3,standard_output:100,deduction_time_hours:0,deductions_json:'[{"hours":1}]'}]};
 assert.equal(buildGcMonthlyScoreSummaries([row])[0].planned_output,100);
 assert.equal(buildGcMonthlyScoreSummaries([{...row,machineLines:[{...row.machineLines[0],deductions_json:'invalid'}]}])[0].planned_output,null);
});


test('GC zero-hour detail cannot conceal missing deduction inputs',()=>{
 const row={...base,operation_mode:'MACHINE',actual_time:0,actual_output:0,machineLines:[{ok_quantity:100,ng_quantity:0,machine_time_hours:2,standard_output:100,deductions_json:'[{"hours":0}]'}]};
 assert.equal(buildGcMonthlyScoreSummaries([row])[0].planned_output,null);
 assert.equal(buildGcMonthlyScoreSummaries([{...row,machineLines:[{...row.machineLines[0],adjustment_minutes:60}]}])[0].planned_output,50);
});


test('GC monthly does not invent zero for missing OK or NG when no total snapshot exists',()=>{
 for(const [ok,ng] of [[100,null],[null,5]]){
  const [r]=buildGcMonthlyScoreSummaries([{...base,actual_output:null,tt_ok:ok,tt_ng:ng,tt:null}]);
  assert.equal(r.actual_output,null);
  assert.equal(r.planned_output,200);
  assert.equal(r.score,null);
 }
 const [r]=buildGcMonthlyScoreSummaries([{...base,actual_output:null,tt_ok:100,tt_ng:0}]);
 assert.equal(r.actual_output,100);
});


test('GC MACHINE monthly line plan never substitutes parent worker deduction for physical time',()=>{
 const row={...base,id:99501,operation_mode:'MACHINE',actual_time:0,actual_output:0,
  deduction_time:1.5,machineLines:[{ok_quantity:100,ng_quantity:0,machine_time_hours:2,standard_output:100,deduction_time_hours:0,deductions_json:'[]'}]};
 const [summary]=buildGcMonthlyScoreSummaries([row]);
 assert.equal(summary.planned_output,100);
 assert.equal(summary.actual_output,100);
 assert.equal(summary.percent,100);
});


test('GC zeroed MACHINE parent line plan reconciles detail total with larger stored deduction',()=>{
 const row={...base,id:99502,operation_mode:'MACHINE',actual_time:0,actual_output:0,
  machineLines:[{ok_quantity:80,ng_quantity:0,machine_time_hours:3,standard_output:100,
   deduction_time_hours:1.5,adjustment_minutes:30,deductions_json:'[{"hours":0.25},{"hours":0.25}]'}]};
 const [summary]=buildGcMonthlyScoreSummaries([row]);
 assert.equal(summary.actual_output,80);
 assert.equal(summary.planned_output,75);
});


test('GC linked physical event quantity is not duplicated across worker monthly scores',()=>{
 const line={machine_event_id:77001,ok_quantity:90,ng_quantity:10,machine_time_hours:8,standard_output:100,deduction_time_hours:0,deductions_json:'[]'};
 const rows=[{...base,id:77011,worker_id:9011,operation_mode:'MACHINE',actual_time:0,actual_output:0,machineLines:[line]},
 {...base,id:77012,worker_id:9012,operation_mode:'MACHINE',actual_time:0,actual_output:0,machineLines:[line]}];
 const summaries=buildGcMonthlyScoreSummaries(rows);
 assert.equal(summaries.length,2);
 for(const summary of summaries){assert.equal(summary.actual_output,null);assert.equal(summary.percent,null);assert.equal(summary.score,null);}
});

test('GC machine monthly invalid date cannot reserve report ID ahead of valid row',()=>{
 const report={...base,id:77020,operation_mode:'MACHINE',machineLines:[{id:1,machine_time_hours:8,deduction_time_hours:0,deductions_json:'[]'}]};
 const summaries=buildGcMachineMonthlySummaries([{...report,work_date:'not-a-date'},{...report,work_date:'2026-12-15'}],new Map());
 assert.equal(summaries.length,1);assert.equal(summaries[0].machine_hours,8);
});


test('GC zeroed MACHINE monthly plan does not use worker-level parent deduction details',()=>{
 const row={...base,id:99503,operation_mode:'MACHINE',actual_time:0,actual_output:0,
  deductions:[{hours:1.5}],machineLines:[{ok_quantity:100,ng_quantity:0,
   machine_time_hours:2,standard_output:100,deduction_time_hours:0,deductions_json:'[]'}]};
 const [summary]=buildGcMonthlyScoreSummaries([row]);
 assert.equal(summary.planned_output,100);
 assert.equal(summary.actual_output,100);
});


test('GC shared linked physical event does not duplicate worker plan or actual',()=>{
 const physicalLine={machine_event_id:88001,ok_quantity:90,ng_quantity:10,
  machine_time_hours:8,standard_output:100,deduction_time_hours:0,deductions_json:'[]'};
 const summaries=buildGcMonthlyScoreSummaries([
  {...base,id:88011,worker_id:9011,operation_mode:'MACHINE',actual_time:0,actual_output:0,machineLines:[physicalLine]},
  {...base,id:88012,worker_id:9012,operation_mode:'MACHINE',actual_time:0,actual_output:0,machineLines:[physicalLine]}
 ]);
 assert.equal(summaries.length,2);
 for(const summary of summaries){assert.equal(summary.actual_output,null);
  assert.equal(summary.planned_output,null);assert.equal(summary.percent,null);assert.equal(summary.score,null);}
});

test('GC zeroed MACHINE monthly summary refuses fractional and unsafe line quantities', () => {
  const line = { machine_time_hours: 2, deduction_time_hours: 0,
    standard_output: 100, ok_quantity: 10, ng_quantity: 0, deductions_json: '[]' };
  for (const field of ['ok_quantity', 'ng_quantity']) {
    for (const value of [1.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
      const [summary] = buildGcMonthlyScoreSummaries([{
        ...base, id: 99101, operation_mode: 'MACHINE', actual_time: 0, actual_output: 0,
        machineLines: [{ ...line, [field]: value }]
      }]);
      assert.equal(summary.actual_output, null, field + ':' + value);
      assert.equal(summary.percent, null, field + ':' + value);
      assert.equal(summary.score, null, field + ':' + value);
    }
  }
});

test('GC zeroed MACHINE monthly output rejects unsafe sum of individually safe quantities', () => {
  const [summary] = buildGcMonthlyScoreSummaries([{
    ...base, id: 99102, operation_mode: 'MACHINE', actual_time: 0, actual_output: 0,
    machineLines: [{ machine_time_hours: 2, deduction_time_hours: 0, standard_output: 100,
      ok_quantity: Number.MAX_SAFE_INTEGER, ng_quantity: 1, deductions_json: '[]' }]
  }]);
  assert.equal(summary.actual_output, null);
  assert.equal(summary.percent, null);
  assert.equal(summary.score, null);
});

test('GC zeroed MACHINE parent without worker lines has unknown monthly credit', () => {
  const [summary] = buildGcMonthlyScoreSummaries([{
    ...base, id: 99103, operation_mode: 'MACHINE',
    actual_time: 0, actual_output: 0, machineLines: []
  }]);
  assert.equal(summary.actual_output, null);
  assert.equal(summary.planned_output, null);
  assert.equal(summary.percent, null);
  assert.equal(summary.score, null);
});

test('GC monthly score ignores malformed unused stored detail when direct detail is valid', () => {
  const [summary] = buildGcMonthlyScoreSummaries([{
    ...base, id: 99104, operation_mode: 'MACHINE',
    actual_time: 0, actual_output: 0, training_percent_snapshot: 100,
    machineLines: [{
      machine_time_hours: 2, deduction_time_hours: 0, standard_output: 100,
      ok_quantity: 100, ng_quantity: 0,
      deductions: [{ hours: 0.5 }], deductions_json: '{malformed'
    }]
  }]);
  assert.equal(summary.actual_output, 100);
  assert.equal(summary.planned_output, 150);
  assert.equal(summary.percent, 100 / 150 * 100);
});
