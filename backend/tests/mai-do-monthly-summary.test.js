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


test('Owner inspection separate process/month score, net hours independent of total deductions and exact boundaries',()=>{
 const {buildInspectionMonthlySummaries}=require('../services/maiDoMonthlySummary');
 for(const code of ['K1','K2']){
  const r={...base,process_code:code,operation_mode:'MANUAL',total_time:5,actual_time:4,deduction_time:2,training_percent_snapshot:50,training_percent:100,actual_output:200};
  const [m]=buildInspectionMonthlySummaries([r,{...r,actual_time:1,actual_output:25}]);
  assert.deepEqual([m.actual_output,m.planned_output,m.percent,m.score],[225,250,90,15]);
  for(const [output,score] of [[202,30],[200,25],[190,20],[180,15],[170,10],[160,10],[159,0]]){
   const [s]=buildInspectionMonthlySummaries([{...r,actual_output:output}]);assert.equal(s.score,score);
  }
  assert.equal(buildInspectionMonthlySummaries([{...r,training_percent_snapshot:null}])[0].score,null);
 }
});

test('common process monthly summaries separate four process identities and historical targets',()=>{const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');const rows=['CAN','EP','XLBV','SX3'].flatMap(process_code=>[{worker_id:1,process_code,status:'approved',work_date:'2026-12-01',actual_time:2,standard_output:80,training_percent_snapshot:50,actual_output:80},{worker_id:1,process_code,status:'approved',work_date:'2026-12-02',actual_time:1,standard_output:100,training_percent_snapshot:50,actual_output:45}]);const result=buildCommonProcessMonthlySummaries(rows);assert.equal(result.length,4);for(const row of result){const expected=['CAN','EP'].includes(row.process_code)?260:130;assert.equal(row.planned_output,row.process_code==='XLBV'?null:expected);assert.equal(row.actual_output,125);if(row.process_code==='XLBV')assert.equal(row.percent,null);else assert.ok(Math.abs(row.percent-125/expected*100)<1e-8);assert.equal(row.score,['CAN','EP'].includes(row.process_code)?0:null);}});

test('CAN and EP monthly target uses saved productive hours and rate without training multiplier',()=>{
 const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 const r={...base,process_code:'CAN',actual_time:2,standard_output:10,actual_output:'12.50',training_percent_snapshot:50};
 const rows=[r,{...r,actual_time:1,standard_output:5,actual_output:'0.10',training_percent_snapshot:null},{...r,actual_time:1,standard_output:5,actual_output:'0.20'},{...r,status:'pending',actual_output:999},{...r,worker_id:2,actual_output:'12.00'},{...r,process_code:'EP',actual_output:15}];
 const result=buildCommonProcessMonthlySummaries(rows);
 const can=result.find(x=>x.process_code==='CAN'&&x.worker_id===1);
 assert.deepEqual([can.report_count,can.actual_output,can.planned_output,can.score],[3,12.8,30,0]);
 assert.equal(can.percent,12.8/30*100);
 assert.equal(result.find(x=>x.worker_id===2).actual_output,12);
 assert.equal(result.find(x=>x.process_code==='EP').planned_output,20);
});

test('monthly common process totals exclude duplicate approved report identities and deleted reports',()=>{
 const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 const r={...base,id:101,process_code:'EP',actual_time:2,standard_output:10,actual_output:15};
 const [m]=buildCommonProcessMonthlySummaries([r,{...r},{...r,id:102,status:'deleted'},{...r,id:103,actual_output:5}]);
 assert.deepEqual([m.report_count,m.actual_output,m.planned_output,m.percent],[2,20,40,50]);
});


test('Owner CAN Q6 and EP H6 use exact score boundaries, totals and unavailable zero plan',()=>{
 const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 for(const process_code of ['CAN','EP']){
  const r={...base,process_code,actual_time:1,standard_output:100,training_percent_snapshot:50};
  for(const [output,expected] of [[101,30],[100,25],[96,25],[95,20],[91,20],[90,15],[86,15],[85,10],[80,10],[79,0]]){
   const [m]=buildCommonProcessMonthlySummaries([{...r,actual_output:output}]);
   assert.equal(m.score,expected,process_code+' output='+output);
  }
  const [m]=buildCommonProcessMonthlySummaries([{...r,id:201,actual_output:101},{...r,id:202,actual_time:9,actual_output:799},{...r,id:201,actual_output:999},{...r,id:203,status:'pending',actual_output:999}]);
  assert.deepEqual([m.report_count,m.actual_output,m.planned_output,m.percent,m.score],[2,900,1000,90,15]);
  const [zero]=buildCommonProcessMonthlySummaries([{...r,actual_time:0,actual_output:12}]);
  assert.deepEqual([zero.planned_output,zero.percent,zero.score],[0,null,null]);
  assert.equal(buildCommonProcessMonthlySummaries([{...r,standard_output:null}])[0].score,null);
 }
 const r={...base,process_code:'CAN',actual_time:1,standard_output:0.15,actual_output:'0.10'};
 const [can]=buildCommonProcessMonthlySummaries([r,{...r,actual_output:'0.20'}]);
 assert.deepEqual([can.actual_output,can.planned_output,can.percent,can.score],[.3,.3,100,25]);
 assert.equal(buildCommonProcessMonthlySummaries([{...r,actual_output:'0.101'}])[0].score,null);
});

test('invalid CAN or EP history invalidates the whole monthly score without dropping the report',()=>{
 const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 for(const [process_code,invalid] of [['CAN','12.345'],['EP','12.5'],['CAN',null],['EP',-1]]){
  const r={...base,process_code,id:801,actual_time:2,standard_output:10,actual_output:'10.00'};
  const [m]=buildCommonProcessMonthlySummaries([r,{...r,id:802,actual_output:invalid},{...r,id:803,status:'pending',actual_output:500}]);
  assert.equal(m.report_count,2);
  assert.deepEqual([m.actual_output,m.planned_output,m.percent,m.score],[null,null,null,null]);
 }
});
test('CAN and EP valid zero output is distinct from unavailable plan or quantity',()=>{
 const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 for(const process_code of ['CAN','EP']){
  const r={...base,process_code,actual_time:2,standard_output:10,actual_output:'0.00'};
  // DECIMAL database columns may return trailing zeroes for integer EP.
  const [m]=buildCommonProcessMonthlySummaries([r]);
  assert.deepEqual([m.report_count,m.actual_output,m.planned_output,m.percent,m.score],[1,0,20,0,0]);
 }
});

 test('manual XLBV SX3 invalid historical quantity retains report count and unavailable aggregate',()=>{
 const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 for(const process_code of ['XLBV','SX3']){
 const row={...base,process_code,operation_mode:'MANUAL',id:991,actual_output:'12.00'};
 const [valid]=buildCommonProcessMonthlySummaries([row]);assert.equal(valid.actual_output,12);assert.equal(valid.score,null);
 const [invalid]=buildCommonProcessMonthlySummaries([row,{...row,id:992,actual_output:'1.25'}]);assert.equal(invalid.report_count,2);assert.deepEqual([invalid.actual_output,invalid.planned_output,invalid.percent,invalid.score],[null,null,null,null]);
 }
});


test('CAN monthly worker totals preserve hundredths, saved hours and legacy identity',()=>{
 const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 const a={...base,process_code:'CAN',id:1001,standard_output:5,actual_time:2,total_time:2.5,deduction_time:.5,actual_output:9.35,tt_ok:9.25,tt_ng:.1};
 const b={...a,id:1002,process_code:undefined,process_id:60002,actual_time:3,total_time:3.5,actual_output:14.65,tt_ok:14.45,tt_ng:.2};
 const [m]=buildCommonProcessMonthlySummaries([a,b,a,{...b,id:1003,status:'pending'},{...b,id:1004,status:'deleted'}]);
 assert.deepEqual([m.report_count,m.planned_output,m.actual_output,m.tt_ok,m.tt_ng,m.actual_time,m.deduction_time,m.total_time,m.percent,m.score,m.ng_rate,m.output_per_hour],[2,25,24,23.7,.3,5,1,6,96,25,.0125,4.8]);
 const [missing]=buildCommonProcessMonthlySummaries([{...a,tt_ok:null,deduction_time:null}]);assert.equal(missing.tt_ok,null);assert.equal(missing.deduction_time,null);
 const [zero]=buildCommonProcessMonthlySummaries([{...a,tt_ok:0,tt_ng:0,actual_output:0}]);assert.equal(zero.tt_ok,0);assert.equal(zero.ng_rate,null);
});


test('XLBV and SX3 monthly operational totals preserve saved values without activating workbook scores',()=>{
 const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 for(const process_code of ['XLBV','SX3']){
  const a={...base,process_code,id:1101,actual_output:12,tt_ok:10,tt_ng:2,actual_time:2,total_time:2.5,deduction_time:.5};
  const b={...a,id:1102,actual_output:8,tt_ok:7,tt_ng:1,actual_time:1,total_time:1.25,deduction_time:.25};
  const [m]=buildCommonProcessMonthlySummaries([a,b,a,{...b,id:1103,status:'pending'},{...b,id:1104,status:'deleted'}]);
  assert.deepEqual([m.report_count,m.actual_output,m.tt_ok,m.tt_ng,m.actual_time,m.total_time,m.deduction_time,m.ng_rate,m.output_per_hour,m.score],[2,20,17,3,3,3.75,.75,.15,20/3,null]);
  const [missing]=buildCommonProcessMonthlySummaries([a,{...b,tt_ok:null,deduction_time:null}]);
  assert.equal(missing.tt_ok,null);assert.equal(missing.deduction_time,null);
  const [invalid]=buildCommonProcessMonthlySummaries([a,{...b,tt_ng:1.25}]);assert.equal(invalid.tt_ng,null);assert.equal(invalid.ng_rate,null);
 }
});

test('XLBV saved output does not depend on unresolved workbook plan inputs',()=>{
 const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 const a={...base,process_code:'XLBV',id:2001,actual_output:12,tt_ok:10,tt_ng:2,actual_time:2,total_time:2.5,deduction_time:.5,standard_output:null,training_percent_snapshot:null};
 const [m]=buildCommonProcessMonthlySummaries([a,{...a,id:2002,actual_output:0,tt_ok:0,tt_ng:0},a,{...a,id:2003,status:'pending'}]);
 assert.deepEqual([m.report_count,m.actual_output,m.tt_ok,m.tt_ng,m.actual_time,m.total_time,m.deduction_time,m.planned_output,m.percent,m.score],[2,12,10,2,4,5,1,null,null,null]);
});

test('SX3 saved operational output survives missing historical target and canonical process identity',()=>{
 const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 const a={...base,process_code:undefined,process_id:9,id:3001,actual_output:12,tt_ok:10,tt_ng:2,actual_time:2,total_time:2.5,deduction_time:.5,standard_output:null,training_percent_snapshot:null};
 const [m]=buildCommonProcessMonthlySummaries([a,{...a,id:3002,actual_output:0,tt_ok:0,tt_ng:0},a,{...a,id:3003,status:'pending'}]);
 assert.deepEqual([m.report_count,m.actual_output,m.tt_ok,m.tt_ng,m.actual_time,m.planned_output,m.percent,m.score,m.output_per_hour],[2,12,10,2,4,null,null,null,3]);
});

test('manual monthly saved decimal hours aggregate without binary drift and keep unknown score',()=>{
 const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 for(const process_code of ['XLBV','SX3']){
  const a={...base,process_code,id:4101,actual_output:3,tt_ok:3,tt_ng:0,actual_time:'0.1000',total_time:'0.2000',deduction_time:'0.1000'};
  const b={...a,id:4102,actual_time:'0.2000',total_time:'0.4000',deduction_time:'0.2000'};
  const [m]=buildCommonProcessMonthlySummaries([a,b,a]);
  assert.deepEqual([m.actual_time,m.total_time,m.deduction_time,m.output_per_hour,m.score],[0.3,0.6,0.3,20,null]);
 }
});

 test('Task11 MAI DO K1 K2 operational totals use saved parent values and independent monthly oracle',()=>{
 const {buildInspectionMonthlySummaries}=require('../services/maiDoMonthlySummary');
 for(const code of ['MAI','DO','K1','K2']){
 const a={...base,process_code:code,id:5101,operation_mode:'MANUAL',actual_time:2,total_time:3,deduction_time:1,standard_output:100,training_percent_snapshot:50,actual_output:90,tt_ok:88,tt_ng:2};
 const b={...a,id:5102,actual_time:1,total_time:1,deduction_time:0,actual_output:45,tt_ok:44,tt_ng:1};
 const build=['MAI','DO'].includes(code)?buildMaiDoMonthlySummaries:buildInspectionMonthlySummaries;
 const [m]=build([a,b,a,{...b,id:5103,status:'pending'}]);
 assert.deepEqual([m.report_count,m.actual_output,m.planned_output,m.percent,m.score,m.tt_ok,m.tt_ng,m.actual_time,m.total_time,m.deduction_time],[2,135,150,90,15,132,3,3,4,1]);
 const [missing]=build([{...a,tt_ok:null,deduction_time:null}]);assert.equal(missing.tt_ok,null);assert.equal(missing.deduction_time,null);
 const [zero]=build([{...a,actual_output:0,tt_ok:0,tt_ng:0}]);assert.equal(zero.tt_ok,0);assert.equal(zero.score,0);
 }
 });

 test('Task11 nine-process mixed approved monthly independent oracle and year boundary',()=>{
 const {buildGcMonthlyScoreSummaries}=require('../services/gcMonthlyScoreSummary');
 const {buildInspectionMonthlySummaries,buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 const codes=['GC','MAI','DO','K1','K2','CAN','EP','XLBV','SX3'];
 const rows=codes.flatMap((process_code,i)=>{
 const a={...base,id:6000+i*10,process_code,operation_mode:'MANUAL',work_date:'2026-12-31',actual_time:2,total_time:3,deduction_time:1,standard_output:100,training_percent_snapshot:50,actual_output:90,tt_ok:88,tt_ng:2};
 const mapping={version:'xlbv-v1',classification:'DIRECT',workerHours:2,eligibleHours:2,trainingFactor:.5,hourlyRate:100,output:90,ok:88,ng:2,maxReportHours:12};
 if(process_code==='XLBV')a.extra_data={xlbv_mapping_v1:mapping};
 return [a,{...a}, {...a,id:a.id+1,work_date:'2027-01-01'}, {...a,id:a.id+2,worker_id:2}, {...a,id:a.id+3,status:'pending',actual_output:999}];
 });
 const result=[...buildGcMonthlyScoreSummaries(rows),...buildMaiDoMonthlySummaries(rows),...buildInspectionMonthlySummaries(rows),...buildCommonProcessMonthlySummaries(rows)];
 assert.equal(result.length,27);
 for(const code of codes){
 const group=result.filter(r=>r.process_code===code);assert.equal(group.length,3);
 for(const m of group){assert.equal(m.report_count,1);assert.equal(m.actual_output,90);assert.equal(m.planned_output,['CAN','EP'].includes(code)?200:100);assert.equal(m.percent,['CAN','EP'].includes(code)?45:90);assert.equal(m.score,code==='SX3'?null:['CAN','EP'].includes(code)?0:15);}
 assert.deepEqual(group.map(r=>[r.worker_id,r.year_month]).sort(),[[1,'2026-12'],[1,'2027-01'],[2,'2026-12']]);
 }
 });
