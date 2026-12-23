'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildMaiDoMonthlySummaries}=require('../services/maiDoMonthlySummary');
const base={worker_id:1,worker_code:'SYNTHETIC',process_code:'MAI',status:'approved',operation_mode:'MACHINE',training_percent_snapshot:80,actual_time:1,standard_output:100,physical_capacity:100,actual_output:80,work_date:'2026-12-01'};
test('approved monthly score uses ratio of totals and separates processes and months',()=>{
 const rows=[base,{...base,physical_capacity:900,actual_time:9,actual_output:576},{...base,process_code:'DO',training_percent_snapshot:50,actual_output:50},{...base,work_date:'2026-11-30'},{...base,status:'pending',actual_output:99999}];
 const result=buildMaiDoMonthlySummaries(rows);
 const mai=result.find(r=>r.process_code==='MAI'&&r.year_month==='2026-12');
 assert.equal(mai.actual_output,656);assert.equal(mai.planned_output,800);assert.equal(mai.percent,82);assert.equal(mai.score,10);assert.equal(mai.report_count,2);
 assert.equal(result.length,3);assert.equal(result.find(r=>r.process_code==='DO').score,25);
});
test('missing historical training, net hours or hourly standard yields unavailable score, not invented target',()=>{
 for(const overrides of [{training_percent_snapshot:null},{actual_time:null},{standard_output:null},{training_percent_snapshot:101}]){
  const [row]=buildMaiDoMonthlySummaries([{...base,...overrides}]);
  assert.equal(row.score,null);assert.equal(row.percent,null);
 }
});
test('manual rows use approved hours and 85% snapshot, zero training stays zero',()=>{
 const [row]=buildMaiDoMonthlySummaries([{...base,operation_mode:'MANUAL',actual_time:8,training_percent_snapshot:85,actual_output:600}]);
 assert.equal(row.planned_output,680);assert.equal(row.actual_output,600);
 const [zero]=buildMaiDoMonthlySummaries([{...base,training_percent_snapshot:0}]);assert.equal(zero.planned_output,0);assert.equal(zero.score,null);
});

test('gross physical capacity is independent of saved net worker target',()=>{
 const [row]=buildMaiDoMonthlySummaries([{...base,physical_capacity:null,total_time:2,deduction_time:1}]);
 assert.equal(row.planned_output,80);assert.equal(row.score,25);
 const [legacy]=buildMaiDoMonthlySummaries([{...base,physical_capacity:200,actual_time:0,total_time:2,deduction_time:1}]);
 assert.equal(legacy.planned_output,80);
});



test('duplicate approved reports are counted once and deleted rows excluded',()=>{
 const row={...base,id:101};
 const [m]=buildMaiDoMonthlySummaries([row,{...row},{...row,id:102,status:'deleted'}]);
 assert.equal(m.report_count,1);assert.equal(m.actual_output,80);
});

test('MAI DO monthly operational totals preserve saved quantities and net hours',()=>{
 for(const process_code of ['MAI','DO']){
 const a={...base,process_code,id:201,actual_time:0,total_time:2,deduction_time:1,tt_ok:78,tt_ng:2};
 const b={...a,id:202,actual_time:2,total_time:3,actual_output:160,tt_ok:155,tt_ng:5};
 const [m]=buildMaiDoMonthlySummaries([a,b,a]);
 assert.deepEqual([m.report_count,m.actual_time,m.total_time,m.deduction_time,m.tt_ok,m.tt_ng,m.output_per_hour],[2,3,5,2,233,7,80]);
 assert.equal(buildMaiDoMonthlySummaries([{...a,tt_ok:null}])[0].tt_ok,null);
 }
});

test('MAI DO negative deduction cannot manufacture net worker hours', () => {
  for (const process_code of ['MAI', 'DO']) {
    const [summary] = buildMaiDoMonthlySummaries([{worker_id: 1, worker_code: '1234', process_code, status: 'approved', operation_mode: 'MACHINE', work_date: '2026-12-01', actual_time: 0, total_time: 8, deduction_time: -1, standard_output: 100, training_percent_snapshot: 80, actual_output: 640}]);
    assert.equal(summary.actual_time, 0);
    assert.equal(summary.planned_output, 0);
    assert.equal(summary.percent, null);
  }
});
