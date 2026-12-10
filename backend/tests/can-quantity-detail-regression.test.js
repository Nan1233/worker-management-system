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
