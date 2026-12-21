'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {calculateProductionMetrics}=require('../../desktop/electron/productionCalculationEngine.cjs');
test('SX3 score stays null and operational ratio preserves zero and missing output',()=>{
 const base={process_code:'SX3',actual_time:2,total_time:2,deduction_time:0,standard_output:100,training_percent_snapshot:100,tt_ok:40,tt_ng:0};
 for(const [output,ratio] of [[40,.2],[0,0],[null,null],[1.5,null]]){
 const result=calculateProductionMetrics({...base,actual_output:output});
 assert.equal(result.score,null);assert.equal(result.achievement,ratio);
 }
});
