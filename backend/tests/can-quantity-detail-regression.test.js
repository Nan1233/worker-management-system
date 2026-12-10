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
