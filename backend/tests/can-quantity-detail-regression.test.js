'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {mergeDefects}=require('../../shared/reportDetailNormalizer.cjs');
const {validProcessQuantity,quantityUnits}=require('../../shared/productionMetricPrimitives.cjs');
test('CAN decimal detail survives child and machine snapshot normalization',()=>{
 const details=[{defect_type_id:11,defect_code:'CAN01',quantity:'0.15'}];
 for(const report of [{process_code:'CAN',tt_ng:'0.15'},{process_id:8,tt_ng:'0.15'}]){
  assert.equal(mergeDefects(report,details)[0].quantity,.15);
  assert.equal(mergeDefects(report,[],[{defects_json:JSON.stringify(details)}])[0].quantity,.15);
  assert.equal(mergeDefects(report,JSON.parse(JSON.stringify(details)))[0].quantity,.15);
 }
 assert.equal(quantityUnits(12.35,'CAN')+quantityUnits(.15,'CAN'),quantityUnits(12.50,'CAN'));
 assert.equal(validProcessQuantity(12.351,'CAN'),false);
 for(const code of ['GC','MAI','DO','K1','K2','EP','XLBV','SX3'])assert.equal(validProcessQuantity(12.35,code),false);
 assert.deepEqual(mergeDefects({process_code:'GC',tt_ng:0},details),[]);
});

test('CAN same approved snapshot preserves kg in backend and desktop metrics',()=>{
 const backend=require('../domain/productionCalculationEngine.cjs');
 const desktop=require('../../desktop/electron/productionCalculationEngine.cjs');
 const base={process_code:'CAN',process_id:8,operation_mode:'MACHINE',total_time:2,actual_time:2,deduction_time:0,standard_output:10,training_percent_snapshot:100,tt_ok:'12.35',tt_ng:'0.15',actual_output:'12.50',defects:[{quantity:'0.15'}]};
 for(const engine of [backend,desktop]){
  const m=engine.calculateProductionMetrics(base);
  assert.deepEqual([m.ok,m.allNg,m.countedNg,m.enteredOutput,m.adjustedOutput],[12.35,.15,.15,12.5,12.5]);
  assert.equal(m.ngRate,.15/12.5);
  const historical=engine.calculateProductionMetrics({...base,tt_ok:'12.00',tt_ng:'0.00',actual_output:'12.00',defects:[]});
  assert.deepEqual([historical.ok,historical.allNg,historical.enteredOutput],[12,0,12]);
 }
 const split={...base,tt_ng:'0.30',actual_output:'12.65',defects:[{quantity:'0.10'},{quantity:'0.20'}]};
 assert.equal(backend.calculateNg(split).detailNg,.30);
 assert.equal(backend.calculateNg({...split,tt_ng:null}).allNg,.30);
 assert.equal(backend.calculateProductionMetrics({...base,process_code:'EP',process_id:7,tt_ok:12,tt_ng:1,actual_output:13,defects:[{quantity:1}]}).enteredOutput,13);
});

test('CAN and EP consumer engines use historical productive hours instead of training or physical capacity',()=>{
 const backend=require('../domain/productionCalculationEngine.cjs');
 const desktop=require('../../desktop/electron/productionCalculationEngine.cjs');
 for(const code of ['CAN','EP']){
  const actual=code==='CAN'?12.5:15;
  const r={process_code:code,actual_time:2,total_time:3,deduction_time:1,standard_output:10,training_percent_snapshot:50,actual_output:actual,tt_ok:code==='CAN'?12.2:14,tt_ng:code==='CAN'?.3:1,defects:code==='CAN'?[{quantity:.1},{quantity:.2}]:[{quantity:1}],machinePerformance:{machine_count:1,maximum_output:30,counted_output:actual}};
  for(const engine of [backend,desktop]){const m=engine.calculateProductionMetrics(r);assert.deepEqual([m.plannedOutput,m.adjustedOutput,m.achievement],[20,actual,actual/20]);if(code==='CAN')assert.equal(engine.calculateNg(r).detailNg,.3);}
 }
});

test('CAN repeated identical defect identity remains exactly 0.30 through validation and read normalization',()=>{
 const {validateProductionReport}=require('../utils/reportValidation');
 const {validateChildTotals}=require('../domain/productionTempChildTotals');
 const defects=[{defect_type_id:11,quantity:.1},{defect_type_id:11,quantity:.2}];
 assert.equal(mergeDefects({process_code:'CAN',tt_ng:.3},defects)[0].quantity,.3);
 assert.equal(mergeDefects({process_code:'CAN',tt_ng:.3},[],[{defects_json:JSON.stringify(defects)}])[0].quantity,.3);
 const r=validateProductionReport({process_id:8,work_date:'2026-12-01',shift:'A',product_name:'SYNTH',machine_no:'SYNTH',total_time:2,actual_time:2,deduction_time:0,standard_output:10,tt_ok:12.35,tt_ng:.3,actual_output:12.65,defects},{enforceBackDate:false});
 assert.equal(r.errors['defects.0.quantity'],undefined);
 assert.equal(r.errors['defects.1.quantity'],undefined);
 assert.equal(r.errors.defects,undefined);
 assert.doesNotThrow(()=>validateChildTotals({process_id:8,tt_ng:.3,deduction_time:0},mergeDefects({process_code:'CAN'},defects),[]));
});

test('batch persistence sends CAN hundredths and non-CAN integer quantities to SQL', async()=>{
 const Module=require('node:module');
 const calls=[]; const executor={query:async(sql,params)=>{calls.push({sql,params});return [{insertId:1,affectedRows:1},[]];}};
 const original=Module._load;
 const fakeDb={};
 const paths=['../models/productionTempDetailWriteModel','../models/productionTempCreateModel'];
 const resolved=paths.map(p=>require.resolve(p));
 const cached=resolved.map(p=>require.cache[p]);
 for(const p of resolved)delete require.cache[p];
 Module._load=function(request,parent,...args){if(/config\/db$/.test(request))return fakeDb;if(request==='./productionTempModelShared')return {query:(ex,sql,params)=>ex.query(sql,params).then(r=>r[0])};return original.call(this,request,parent,...args);};
 let detail,create;try{[detail,create]=paths.map(p=>require(p));}finally{Module._load=original;for(let i=0;i<resolved.length;i++){if(cached[i])require.cache[resolved[i]]=cached[i];else delete require.cache[resolved[i]];}}
 for(const processId of [8,7]){
  calls.length=0;
  const defects=[{defect_type_id:1,quantity:processId===8?.15:1}];
  const line={machine_code:'SYNTH',product_code:'P',ok_quantity:processId===8?12.35:12,ng_quantity:defects[0].quantity,defects};
  await detail.createDefectsBatch([{tempReportId:1,processId,items:defects}],executor);
  await create.replaceMachineLinesBatch([{tempReportId:1,processId,machineLines:[line]}],executor);
  assert.equal(calls.length,3);
  assert.deepEqual(calls[0].params,[1,1,line.ng_quantity]);
  assert.deepEqual(calls[1].params.slice(14,16),[line.ok_quantity,line.ng_quantity]);
  assert.equal(calls[2].params[5],line.ng_quantity);
 }
});


test('CAN and EP ID-only snapshots retain historical plan and decimal parity',()=>{
 const backend=require('../domain/productionCalculationEngine.cjs');
 const desktop=require('../../desktop/electron/productionCalculationEngine.cjs');
 for(const [process_id,ok,ng,output] of [[8,12.35,.15,12.5],[7,12,1,13]]){
  const row={process_id,actual_time:2,total_time:3,deduction_time:1,standard_output:10,training_percent_snapshot:50,tt_ok:ok,tt_ng:ng,actual_output:output,defects:[{quantity:ng}],machinePerformance:{machine_count:1,maximum_output:30,counted_output:output}};
  for(const engine of [backend,desktop]){
   const m=engine.calculateProductionMetrics(row);
   assert.deepEqual([m.ok,m.allNg,m.enteredOutput,m.adjustedOutput,m.plannedOutput,m.achievement],[ok,ng,output,output,20,output/20]);
  }
 }
 assert.equal(quantityUnits(12.35,' can '),1235);
});


test('CAN output arithmetic uses exact hundredths in manual edit adapters',()=>{
 const {calculateProductionOutput}=require('../../shared/productionOutput.cjs');
 const {recalculateReportOutput}=require('../utils/productionOutputCalculation');
 const defects=[{quantity:.10},{quantity:.20}];
 assert.deepEqual(calculateProductionOutput({ok:12.35,defects:[{quantity:.15}],processCode:'CAN'}),{ttOk:12.35,totalNg:.15,countedNg:.15,actualOutput:12.5});
 assert.equal(recalculateReportOutput({ttOk:12.35,defects,processCode:'CAN'}).totalNg,.30);
 assert.equal(recalculateReportOutput({ttOk:12.35,defects,processCode:'CAN'}).actualOutput,12.65);
 assert.throws(()=>calculateProductionOutput({ok:12.351,processCode:'CAN'}),RangeError);
});


test('CAN, EP, XLBV and SX3 reject invalid child quantities instead of silently truncating',()=>{
 const {validateChildTotals}=require('../domain/productionTempChildTotals');
 for(const code of ['CAN','EP','XLBV','SX3']){
  const data={process_code:code,process_id:code==='CAN'?8:code==='EP'?7:undefined,tt_ng:1,deduction_time:0};
  for(const quantity of [1.001,-1,'invalid'])assert.throws(()=>validateChildTotals(data,[{quantity}],[]),e=>e.status===422&&e.code==='NG_DETAIL_QUANTITY_INVALID');
  assert.doesNotThrow(()=>validateChildTotals(data,[{quantity:1}],[]));
 }
});


test('CAN and EP preserve missing output, reject negative plan and ignore training in worker output per hour',()=>{
 const engines=[require('../domain/productionCalculationEngine.cjs'),require('../../desktop/electron/productionCalculationEngine.cjs')];
 for(const process_code of ['CAN','EP'])for(const engine of engines){
  const r={process_code,actual_time:2,total_time:3,deduction_time:1,standard_output:10,training_percent_snapshot:50,actual_output:12,tt_ok:11,tt_ng:1};
  const settings={output_formula:'ENTERED_X_TRAINING',apply_training_percent:1};
  const m=engine.calculateProductionMetrics(r,settings);
  assert.deepEqual([m.adjustedOutput,m.outputPerHour,m.plannedOutput,m.achievement],[12,6,20,.6]);
  const missing=engine.calculateProductionMetrics({...r,actual_output:null},settings);
  assert.equal(missing.enteredOutput,null);assert.equal(missing.achievement,null);
  assert.equal(engine.calculateProductionMetrics({...r,standard_output:-1},settings).plannedOutput,null);
  assert.equal(engine.calculateProductionMetrics({...r,standard_output:0},settings).achievement,null);
 }
});


test('CAN and EP engines preserve invalid historical quantities as unavailable',()=>{
 const engines=[require('../domain/productionCalculationEngine.cjs'),require('../../desktop/electron/productionCalculationEngine.cjs')];
 for(const [process_code,invalid] of [['CAN',1.001],['EP',1.5]])for(const engine of engines){
  const r={process_code,actual_time:2,standard_output:10,actual_output:invalid,tt_ok:invalid,tt_ng:invalid,defects:[{quantity:invalid}]};
  const m=engine.calculateProductionMetrics(r);
  assert.deepEqual([m.ok,m.allNg,m.enteredOutput,m.achievement],[null,null,null,null]);
  assert.equal(engine.calculateNg(r).detailNg,null);
  assert.equal(engine.calculateNg({...r,tt_ng:null}).allNg,null);
 }
});


test('CAN parent validation rejects one-cent discrepancies and invalid raw precision',()=>{
 const {validateProductionReport}=require('../utils/reportValidation');
 const base={process_id:8,work_date:'2026-12-01',shift:'A',product_name:'SYNTH',machine_no:'SYNTH',total_time:2,actual_time:2,deduction_time:0,standard_output:10,tt_ok:12.35,tt_ng:.3,actual_output:12.65,defects:[{defect_type_id:11,quantity:.1},{defect_type_id:12,quantity:.2}]};
 const check=patch=>validateProductionReport({...base,...patch},{enforceBackDate:false}).errors;
 assert.equal(check({}).tt_ng,undefined);assert.equal(check({}).actual_output,undefined);
 assert.equal(check({tt_ng:.01,actual_output:12.36,defects:[{defect_type_id:11,quantity:.01}]}).tt_ng,undefined);
 assert.ok(check({tt_ng:.31}).tt_ng);assert.ok(check({actual_output:12.66}).actual_output);
 for(const quantity of [-.01,.001])assert.ok(check({defects:[{defect_type_id:11,quantity} ]})['defects.0.quantity']);
});


test('CAN Excel time resolution never invents missing worker hours',()=>{
 const {resolveReportExportTimes}=require('../services/commonProcessExportTimes');
 const base={process_id:8,total_time:3,actual_time:null,deduction_time:1,machineLines:[{machine_time_hours:8}]};
 assert.deepEqual([resolveReportExportTimes(base).totalHours,resolveReportExportTimes(base).actualHours,resolveReportExportTimes(base).deductionHours],[3,null,1]);
 assert.equal(resolveReportExportTimes({...base,actual_time:0}).actualHours,0);
 assert.equal(resolveReportExportTimes({...base,actual_time:2}).actualHours,2);
});


test('EP canonical and legacy export preserve saved net hours and missing values',()=>{
 const {resolveReportExportTimes}=require('../services/commonProcessExportTimes');
 for(const process_id of [7,60003]){
  const row={process_id,total_time:3,actual_time:null,deduction_time:1,machineLines:[{machine_time_hours:9}]};
  assert.equal(resolveReportExportTimes(row).actualHours,null);
  assert.equal(resolveReportExportTimes({...row,actual_time:0}).actualHours,0);
  assert.equal(resolveReportExportTimes({...row,actual_time:2}).actualHours,2);
 }
});


test('EP legacy ID engine preserves null and zero rather than rounding fractional pieces',()=>{
 for(const engine of [require('../domain/productionCalculationEngine.cjs'),require('../../desktop/electron/productionCalculationEngine.cjs')])for(const identity of [{process_id:7},{process_id:60003},{process_code:'EP'}])for(const [value,expected] of [[null,null],[0,0],[5,5],[1.5,null]]){
  const m=engine.calculateProductionMetrics({...identity,actual_output:value,tt_ok:value,tt_ng:value,actual_time:null,total_time:null,deduction_time:null});
  assert.deepEqual([m.enteredOutput,m.ok,m.allNg,m.actualTime,m.workingTime,m.deductionTime],[expected,expected,expected,null,null,null]);
 }
});
