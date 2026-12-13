'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const Module = require('node:module');

const file = path.join(__dirname, '../src/pages/manager/managerReportsPresentation.ts');
const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loaded = new Module(file, module);
loaded.filename = file;
loaded.paths = Module._nodeModulePaths(path.dirname(file));
loaded._compile(js, file);
const { kpi, rangeFor, processLabel, getStoredExtraData, metricStyle } = loaded.exports;

test('pending KPI honors persisted standard/productivity/training snapshots', () => {
  const result = kpi({
    tt_ok: 90, tt_ng: 10, actual_output: 100,
    tt_dinh_muc_snapshot: 200, nang_suat_percent_snapshot: 50,
    training_percent_snapshot: 75, ng_defect_type_count: 2,
  });
  assert.equal(result.ttDinhMuc, 200);
  assert.equal(result.nangSuat, 50);
  assert.equal(result.hv, 75);
  assert.equal(result.dat, 90);
  assert.equal(result.ngTypeCount, 2);
});

test('machine-line fallback uses net hours and does not invent a missing standard', () => {
  const machine = kpi({
    actual_output: 50, tt_ok: 48, tt_ng: 2,
    machine_lines: [{ machine_time_hours: 4, deduction_time_hours: 1, standard_output: 20 }],
  });
  assert.equal(machine.ttDinhMuc, 60);
  assert.ok(Math.abs(machine.nangSuat - 50 / 60 * 100) < 0.00001);

  const missing = kpi({ tt_ok: 10, tt_ng: 1, actual_output: 11, standard_missing_lines: 1 });
  assert.equal(missing.ttDinhMuc, 0);
  assert.equal(missing.nangSuat, 0);
  assert.equal(missing.standardMissing, true);
});

test('date filter preserves Monday-Sunday weeks across year boundary', () => {
  assert.deepEqual(rangeFor('2026-01-01', 'week'), { dateFrom: '2025-12-29', dateTo: '2026-01-04' });
  assert.deepEqual(rangeFor('2026-11-10', 'month'), { dateFrom: '2026-11-01', dateTo: '2026-11-30' });
});

test('non-product work label and metric colors keep existing display behavior', () => {
  const report = {
    process_name: 'Gia công',
    extra_data: JSON.stringify({ non_product_work: true, work_type: '5S' }),
  };
  assert.equal(processLabel(report), 'Gia công · Công việc khác (5S)');
  assert.deepEqual(getStoredExtraData('{invalid'), {});
  assert.equal(metricStyle('productivity', 70).fontWeight, 800);
  assert.deepEqual(metricStyle('productivity', 90), {});
});


test('approved GC PRODUCT presentation uses historical training plan, not physical capacity or current training', () => {
  const approvedFile = path.join(__dirname, '../src/pages/manager/approvedReportsPresentation.ts');
  const approved = new Module(approvedFile, module);
  approved.filename = approvedFile;
  approved.paths = Module._nodeModulePaths(path.dirname(approvedFile));
  const originalRequire = approved.require.bind(approved);
  approved.require = id => id === './managerReportsPresentation' ? loaded.exports : originalRequire(id);
  approved._compile(ts.transpileModule(fs.readFileSync(approvedFile,'utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
  }).outputText,approvedFile);
  const report={process_code:'GC',operation_mode:'MANUAL',status:'approved',total_time:5,actual_time:4,deduction_time:1,
    standard_output:100,training_percent_snapshot:50,training_percent:100,actual_output:200,tt_ok:185,tt_ng:15,kqd_tuot:5};
  const result=approved.exports.kpi(report);
  assert.deepEqual([result.totalTime,result.actualTime,result.hv,result.ttDinhMuc,result.actual,result.ok,result.ng,result.nangSuat],
    [5,4,50,200,200,185,15,100]);
  assert.equal(approved.exports.kpi({...report,training_percent_snapshot:null}).ttDinhMuc,0);
  const machine=approved.exports.kpi({...report,operation_mode:'MACHINE',machine_lines:[{machine_time_hours:5,deduction_time_hours:1,standard_output:100}]});
  assert.equal(machine.ttDinhMuc,400,'GC MACHINE presentation unchanged');
  const worker=fs.readFileSync(path.join(__dirname,'../src/pages/worker/ProductionReadonlyDetail.tsx'),'utf8');
  assert.match(worker,/gcKpi = isApprovedGcProduct \? approvedReportKpi\(r\)/);
  assert.match(worker,/const historicalKpi = commonHourly \? approvedReportKpi\(r\) : gcKpi/);
  assert.match(worker,/historicalKpi \? historicalKpi\.ttDinhMuc/);
  assert.match(worker,/gcKpi.nangSuat/);
});


test('Manager approved MAI MACHINE KPI matches the four HTTP and XLSX runs', () => {
  const approvedFile=path.join(__dirname,'../src/pages/manager/approvedReportsPresentation.ts');
  const approved=new Module(approvedFile,module);
  approved.filename=approvedFile;
  approved.paths=Module._nodeModulePaths(path.dirname(approvedFile));
  const originalRequire=approved.require.bind(approved);
  approved.require=id=>id==='./managerReportsPresentation'?loaded.exports:originalRequire(id);
  approved._compile(ts.transpileModule(fs.readFileSync(approvedFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,approvedFile);
  const runs=[[2,.25,100,90,10],[1,.25,120,50,5],[1,.25,100,40,5],[2,.5,120,100,10]];
  const metrics=runs.map(([net,cut,rate,ok,ng])=>approved.exports.kpi({process_code:'MAI',operation_mode:'MACHINE',status:'approved',total_time:net+cut,actual_time:net,deduction_time:cut,standard_output:rate,training_percent_snapshot:50,training_percent:100,tt_ok:ok,tt_ng:ng,actual_output:ok+ng,machine_lines:[{machine_time_hours:net+cut,deduction_time_hours:cut,standard_output:rate,maximum_output:(net+cut)*rate}]}));
  for(const [i,m] of metrics.entries()){
    const [net,cut,rate,ok,ng]=runs[i],plan=net*rate*.5;
    assert.deepEqual([m.totalTime,m.actualTime,m.hv,m.ttDinhMuc,m.actual,m.ok,m.ng],[net+cut,net,50,plan,ok+ng,ok,ng]);
    assert.ok(Math.abs(m.nangSuat-(ok+ng)/plan*100)<1e-8);
  }
  const sum=key=>metrics.reduce((n,m)=>n+m[key],0);
  assert.deepEqual(['totalTime','actualTime','ttDinhMuc','actual','ok','ng'].map(sum),[7.25,6,330,310,280,30]);
  // DO single-machine approved report uses the same presentation consumer.
  for(const [ok,ng] of [[90,10],[91,9],[93,7],[91,9]]){
    const m=approved.exports.kpi({process_code:'DO',operation_mode:'MACHINE',status:'approved',total_time:2.25,actual_time:2,deduction_time:.25,standard_output:100,training_percent_snapshot:50,training_percent:100,tt_ok:ok,tt_ng:ng,actual_output:100,machine_lines:[{machine_time_hours:2.25,deduction_time_hours:.25,standard_output:100,maximum_output:225}]});
    assert.deepEqual([m.totalTime,m.actualTime,m.hv,m.ttDinhMuc,m.actual,m.ok,m.ng,m.nangSuat],[2.25,2,50,100,100,ok,ng,100]);
  }
});


test('Owner inspection KPI uses persisted net time, historical training and raw TT independently of total deductions',()=>{
 const approvedFile=path.join(__dirname,'../src/pages/manager/approvedReportsPresentation.ts');
 const approved=new Module(approvedFile,module);approved.filename=approvedFile;approved.paths=Module._nodeModulePaths(path.dirname(approvedFile));
 const originalRequire=approved.require.bind(approved);
 approved.require=id=>id==='./managerReportsPresentation'?loaded.exports:originalRequire(id);
 approved._compile(ts.transpileModule(fs.readFileSync(approvedFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,approvedFile);
 for(const code of ['K1','K2']){
  const report={process_code:code,operation_mode:'MANUAL',status:'approved',total_time:5,actual_time:4,deduction_time:2,standard_output:100,training_percent_snapshot:50,training_percent:100,actual_output:200,tt_ok:185,tt_ng:15};
  const m=approved.exports.kpi(report);
  assert.deepEqual([m.totalTime,m.actualTime,m.hv,m.ttDinhMuc,m.actual,m.ok,m.ng,m.nangSuat],[5,4,50,200,200,185,15,100]);
  assert.equal(approved.exports.kpi({...report,training_percent_snapshot:null}).ttDinhMuc,0);
 }
});

test('CAN EP pending presentation uses productive hours, raw TT and historical hourly rate',()=>{
 for(const process_code of ['CAN','EP']){const actual=process_code==='CAN'?12.5:15;const m=kpi({process_code,actual_output:actual,tt_ok:process_code==='CAN'?12.35:14,tt_ng:process_code==='CAN'?.15:1,actual_time:2,standard_output:10,training_percent_snapshot:50,tt_dinh_muc_snapshot:30,nang_suat_percent_snapshot:99});assert.deepEqual([m.actual,m.ttDinhMuc,m.nangSuat],[actual,20,actual/20*100]);}
});

test('CAN pending and approved historical worker plan never substitutes current rate or machine hours for missing or zero values',()=>{
 const approvedFile=path.join(__dirname,'../src/pages/manager/approvedReportsPresentation.ts');
 const approved=new Module(approvedFile,module);approved.filename=approvedFile;approved.paths=Module._nodeModulePaths(path.dirname(approvedFile));
 const originalRequire=approved.require.bind(approved);
 approved.require=id=>id==='./managerReportsPresentation'?loaded.exports:originalRequire(id);
 approved._compile(ts.transpileModule(fs.readFileSync(approvedFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,approvedFile);
 const base={process_id:8,process_code:'CAN',actual_output:12.35,tt_ok:12.15,tt_ng:.2,actual_time:2,standard_output:10,training_percent_snapshot:50,training_percent:100,target_output:99,machine_lines:[{machine_time_hours:5,standard_output:99}]};
 for(const calc of [kpi,approved.exports.kpi]){
  const valid=calc(base);
  assert.deepEqual([valid.actual,valid.ttDinhMuc,valid.nangSuat,valid.hv],[12.35,20,12.35/20*100,50]);
  for(const missing of [{standard_output:0},{standard_output:null},{actual_time:0},{actual_time:null}]){
   const m=calc({...base,...missing});
   assert.equal(m.ttDinhMuc,Object.values(missing)[0] === null ? null : 0);
   assert.equal(loaded.exports.fmt(m.ttDinhMuc),Object.values(missing)[0] === null ? "—" : "0");
   assert.equal(m.nangSuat,null);
   assert.equal(loaded.exports.pct(m.nangSuat),'—');
   assert.deepEqual(metricStyle('productivity',m.nangSuat),{});
  }
  const zeroOutput=calc({...base,actual_output:0});
  assert.equal(zeroOutput.nangSuat,0);
  assert.equal(loaded.exports.pct(zeroOutput.nangSuat),'0%');
 }
});
test('CAN monthly breakdown retains unavailable score distinctly from valid zero score',()=>{
 const p=path.join(__dirname,'../src/pages/manager/monthlyProcessBreakdowns.ts');
 const m=new Module(p,module);m.filename=p;m.paths=Module._nodeModulePaths(path.dirname(p));
 m._compile(ts.transpileModule(fs.readFileSync(p,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,p);
 const result=m.exports.monthlyProcessBreakdowns({common_process_monthly_summary:[
  {worker_code:'1234',process_code:'CAN',percent:null,score:null},
  {worker_code:'1235',process_code:'CAN',percent:0,score:0}
 ]});
 assert.deepEqual(result.get('1234'),['Cán — (chưa xác định điểm)']);
 assert.deepEqual(result.get('1235'),['Cán 0% (0 điểm)']);
});


test('legacy EP presentation preserves missing plan and ignores machine and training fallback',()=>{
 const p=path.join(__dirname,'../src/pages/manager/approvedReportsPresentation.ts');
 const approved=new Module(p,module);approved.filename=p;approved.paths=Module._nodeModulePaths(path.dirname(p));
 const originalRequire=approved.require.bind(approved);approved.require=id=>id==='./managerReportsPresentation'?loaded.exports:originalRequire(id);
 approved._compile(ts.transpileModule(fs.readFileSync(p,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,p);
 for(const calc of [kpi,approved.exports.kpi]){
  const row={process_id:60003,actual_output:15,tt_ok:14,tt_ng:1,actual_time:2,standard_output:10,training_percent_snapshot:50,machine_lines:[{machine_time_hours:9,standard_output:100}]};
  assert.deepEqual([calc(row).ttDinhMuc,calc(row).nangSuat],[20,75]);
  assert.equal(calc({...row,actual_time:null}).ttDinhMuc,null);
  assert.equal(calc({...row,standard_output:0}).ttDinhMuc,0);
 }
});


test('EP pending and approved KPI distinguish missing, zero and invalid piece quantities',()=>{
 const p=path.join(__dirname,'../src/pages/manager/approvedReportsPresentation.ts');
 const approved=new Module(p,module);approved.filename=p;approved.paths=Module._nodeModulePaths(path.dirname(p));
 const originalRequire=approved.require.bind(approved);approved.require=id=>id==='./managerReportsPresentation'?loaded.exports:originalRequire(id);
 approved._compile(ts.transpileModule(fs.readFileSync(p,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,approvedFileForTest());
 function approvedFileForTest(){return p;}
 for(const calc of [kpi,approved.exports.kpi])for(const identity of [{process_code:'EP'},{process_id:7},{process_id:60003}]){
  const base={...identity,actual_output:10,standard_output:5,actual_time:2,total_time:3};
  for(const [value,expected] of [[null,null],[undefined,null],['',null],[0,0],[5,5],['5.00',5],[1.5,null]]){
   const result=calc({...base,tt_ok:value,tt_ng:value});assert.equal(result.ok,expected);assert.equal(result.ng,expected);
   assert.equal(loaded.exports.fmt(result.ok),expected===null?'—':String(expected));
  }
 }
 for(const value of [null,0,2]){const result=approved.exports.kpi({process_id:60003,actual_time:value,total_time:value});assert.equal(result.actualTime,value);assert.equal(result.totalTime,value);}
});

 test('XLBV canonical and legacy pending/approved KPI never infer missing quantities or plans',()=>{
 const af=path.join(__dirname,'../src/pages/manager/approvedReportsPresentation.ts');const a=new Module(af,module);a.filename=af;a.paths=Module._nodeModulePaths(path.dirname(af));const orig=a.require.bind(a);a.require=id=>id==='./managerReportsPresentation'?loaded.exports:orig(id);a._compile(ts.transpileModule(fs.readFileSync(af,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,af);
 for(const fn of [kpi,a.exports.kpi])for(const identity of [{process_code:'XLBV'},{process_id:6},{process_id:60004}])for(const value of [null,'',1.5,-1,0,93]){const m=fn({...identity,actual_output:value,tt_ok:value,tt_ng:0,standard_output:80,actual_time:2,tt_dinh_muc:160,nang_suat_percent:100,training_percent_snapshot:50});const expected=value===0||value===93?value:null;assert.deepEqual([m.actual,m.ok,m.ng,m.ttDinhMuc,m.nangSuat,m.hv],[expected,expected,0,null,null,null]);}
});

test('XLBV pending and approved KPI resolve only consistent saved v1 metadata',()=>{
 const approvedFile=path.join(__dirname,'../src/pages/manager/approvedReportsPresentation.ts');
 const approved=new Module(approvedFile,module);approved.filename=approvedFile;approved.paths=Module._nodeModulePaths(path.dirname(approvedFile));const req=approved.require.bind(approved);approved.require=id=>id==='./managerReportsPresentation'?loaded.exports:req(id);approved._compile(ts.transpileModule(fs.readFileSync(approvedFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,approvedFile);
 const report={process_code:'XLBV',actual_time:5,total_time:6,standard_output:100,training_percent_snapshot:50,actual_output:190,tt_ok:185,tt_ng:5};
 const snapshot={version:'xlbv-v1',classification:'DIRECT',workerHours:5,eligibleHours:4,trainingFactor:.5,hourlyRate:100,output:190,ok:185,ng:5,maxReportHours:12};
 for(const fn of [kpi,approved.exports.kpi]){
 const mapped=fn({...report,extra_data:{xlbv_mapping_v1:snapshot}});assert.deepEqual([mapped.ttDinhMuc,mapped.nangSuat,mapped.hv,mapped.classification],[200,95,50,'DIRECT']);
 for(const extra_data of [{},{xlbv_mapping_v1:{...snapshot,eligibleHours:6}},{xlbv_mapping_v1:{...snapshot,output:191}}]){const x=fn({...report,extra_data});assert.deepEqual([x.ttDinhMuc,x.nangSuat,x.hv],[null,null,null]);}
 const outside=fn({...report,extra_data:{xlbv_mapping_v1:{...snapshot,classification:'OUTSIDE',eligibleHours:0,description:'outside'}}});assert.deepEqual([outside.ttDinhMuc,outside.nangSuat,outside.hv,outside.classification],[null,null,50,'OUTSIDE']);
 }
});

test('SX3 pending and approved KPI preserve saved whole pieces and never replace zero or missing output with OK plus NG',()=>{
 const af=path.join(__dirname,'../src/pages/manager/approvedReportsPresentation.ts');const a=new Module(af,module);a.filename=af;a.paths=Module._nodeModulePaths(path.dirname(af));const orig=a.require.bind(a);a.require=id=>id==='./managerReportsPresentation'?loaded.exports:orig(id);a._compile(ts.transpileModule(fs.readFileSync(af,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,af);
 for(const fn of [kpi,a.exports.kpi])for(const identity of [{process_code:'SX3'},{process_id:9}])for(const [value,expected] of [[null,null],['',null],[1.5,null],[-1,null],[0,0],['12.00',12]]){const m=fn({...identity,actual_output:value,tt_ok:10,tt_ng:2,actual_time:2,standard_output:100});assert.equal(m.actual,expected);assert.equal(m.ok,10);assert.equal(m.ng,2);assert.equal(m.pp,expected>0?2/expected*100:null);}
});
