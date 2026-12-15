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

test('manager approved report monthly response exposes the GC score summary', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../controllers/managerApprovedReportsController.js'), 'utf8');
  assert.match(source, /buildGcMonthlyScoreSummaries/);
  assert.match(source, /gc_monthly_summary:/);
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

test('manager monthly response attaches canonical GC machine accounting alongside worker scores', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../controllers/managerApprovedReportsController.js'), 'utf8');
  assert.match(source, /buildGcMachineMonthlySummaries/);
  assert.match(source, /gc_machine_monthly_summary:/);
  assert.match(source, /loadGcMonthlyMachineAccounting\(db,rows\)/);
  assert.match(source, /\$\{monthlyAccountingProjection\}/);
  const shared = fs.readFileSync(path.resolve(__dirname, '../services/gcMonthlyAccountingData.js'), 'utf8');
  assert.match(shared, /LEFT JOIN machine_production_events/);
  assert.match(shared, /COALESCE\(NULLIF\(pr\.actual_time,0\),GREATEST\(0/);
});

test('shared event loader and dashboard monthly accounting preserve identities and independent snapshots', async () => {
  const {loadGcMonthlyMachineAccounting}=require('../services/gcMonthlyAccountingData');
  const rows=[
    {...base,id:201,worker_id:9001,operation_mode:'MACHINE',actual_time:3,worker_participation_hours:4,worker_deduction_snapshot:1},
    {...base,id:202,worker_id:9002,operation_mode:'MACHINE',actual_time:2,worker_participation_hours:4,worker_deduction_snapshot:2},
    {...base,id:203,process_code:'MAI',operation_mode:'MACHINE'},
  ];
  const db={promise:()=>({query:async(sql,params)=>{
    assert.deepEqual(params,[201,202]);
    if(sql.includes('gc_worker_report_groups')) return [[]];
    assert.match(sql,/LEFT JOIN machine_production_events/);
    return [[201,202].map((id,i)=>({id:i+1,report_id:id,machine_event_id:7,machine_time_hours:4,accounting_event_id:7,accounting_event_hours:8,accounting_event_deduction_hours:0.5}))];
  }})};
  const {gcMachineReports,machineEventsById}=await loadGcMonthlyMachineAccounting(db,rows);
  assert.equal(gcMachineReports.length,2);
  assert.equal(machineEventsById.size,1);
  assert.deepEqual(buildGcMonthlyScoreSummaries(rows).map(x=>[x.planned_output,x.worker_hours,x.worker_deduction_hours]),[[150,4,1],[100,4,2]]);
  const [m]=buildGcMachineMonthlySummaries([...gcMachineReports,gcMachineReports[0]],machineEventsById);
  assert.deepEqual([m.machine_hours,m.machine_deduction_hours,m.net_machine_hours],[8,0.5,7.5]);
});

test('dashboard GC path uses shared snapshot projection, loader and both monthly aggregators under approved scope',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const source=fs.readFileSync(path.resolve(__dirname,'../controllers/dashboardController.js'),'utf8');
 const start=source.indexOf('// Match the accepted Manager monthly projection');
 const end=source.indexOf('// Use the same approved',start);
 assert.ok(start>=0&&end>start);
 const gc=source.slice(start,end);
 assert.match(gc,/\$\{monthlyAccountingProjection\}/);
 assert.match(gc,/p\.process_code='GC' AND pr\.status='approved'/);
 assert.match(gc,/split_from_report_id/);
 assert.match(gc,/getScopeSql\(scopedUser,'pr'\)/);
 assert.match(gc,/loadGcMonthlyMachineAccounting\(db,rows\)/);
 assert.match(gc,/buildGcMonthlyScoreSummaries\(rows\)/);
 assert.match(gc,/buildGcMachineMonthlySummaries\(gcMachineReports,machineEventsById\)/);
});

require('node:test')('explicit GC group net hours and training are independent of physical hours',()=>{
 const assert=require('node:assert/strict');const {buildGcMonthlyScoreSummaries}=require('../services/gcMonthlyScoreSummary');
 const rows=[{id:901,worker_id:901,process_code:'GC',status:'approved',work_date:'2026-12-01',actual_time:3,standard_output:100,training_percent_snapshot:100,actual_output:100,extra_data:{gc_group_machine_count:1},gcWorkerGroup:{key:'a',gross:3,deduction:0.5}},{id:902,worker_id:902,process_code:'GC',status:'approved',work_date:'2026-12-01',actual_time:4,standard_output:100,training_percent_snapshot:50,actual_output:100,extra_data:{gc_group_machine_count:1},gcWorkerGroup:{key:'b',gross:4,deduction:1}}];
 assert.deepEqual(buildGcMonthlyScoreSummaries(rows).map(r=>[r.worker_hours,r.worker_deduction_hours,r.planned_output]),[[2.5,0.5,250],[3,1,150]]);
 rows[0].gcWorkerGroup.deduction=null;assert.equal(buildGcMonthlyScoreSummaries(rows)[0].worker_hours,null);
 rows[0].gcWorkerGroup.deduction=0;assert.equal(buildGcMonthlyScoreSummaries(rows)[0].worker_hours,3);
});

 test('Task17 multi-machine group preserves per-line plans and counts worker group once',()=>{
  const group={key:'multi-9001',gross:4,deduction:0.5};
  const rows=[{...base,id:951,operation_mode:'MACHINE',actual_time:3,standard_output:100,extra_data:{gc_group_machine_count:2},gcWorkerGroup:group,machineLines:[{id:951,machine_event_id:951,machine_time_hours:3}]},{...base,id:952,operation_mode:'MACHINE',actual_time:2,standard_output:120,extra_data:JSON.stringify({gc_group_machine_count:2}),gcWorkerGroup:group,machineLines:[{id:952,machine_event_id:952,machine_time_hours:2}]}];
  const events=new Map([[951,{id:951,machine_time_hours:3,physical_deduction_hours:0}],[952,{id:952,machine_time_hours:2,physical_deduction_hours:0.25}]]);
  for(const ordered of [rows,[...rows].reverse()]){
   const [w]=buildGcMonthlyScoreSummaries(ordered);assert.deepEqual([w.report_count,w.worker_hours,w.worker_deduction_hours,w.planned_output],[2,3.5,0.5,270]);
   const [m]=buildGcMachineMonthlySummaries(ordered,events);assert.deepEqual([m.machine_hours,m.machine_deduction_hours,m.net_machine_hours],[5,0.25,4.75]);
  }
  group.deduction=null;const [unknown]=buildGcMonthlyScoreSummaries(rows);assert.deepEqual([unknown.worker_hours,unknown.worker_deduction_hours,unknown.planned_output],[null,null,270]);
  group.deduction=0;const [zero]=buildGcMonthlyScoreSummaries(rows);assert.deepEqual([zero.worker_hours,zero.worker_deduction_hours,zero.planned_output],[4,0,270]);
 });
