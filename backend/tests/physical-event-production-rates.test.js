'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {calculateProductionRates}=require('../domain/productionRates.cjs');
const {calculateProductionNgRate}=require('../domain/productionNgRate.cjs');
test('physical event output does not overwrite worker reporting KPI',()=>{
 const result=calculateProductionRates({adjustedOutput:30,enteredOutput:30,actualTime:3,standard:10,factor:1,applyTrainingPercent:1,outputPerHourFormula:'ADJUSTED_OUTPUT_DIV_ACTUAL_TIME',achievementFormula:'OUTPUT_PER_HOUR_DIV_STANDARD',hasMachinePerformance:true,machinePerformance:{scope:'PHYSICAL_EVENT',counted_output:140,maximum_output:140},asNumber:v=>v==null?null:Number(v)});
 assert.equal(result.adjustedOutput,30); assert.equal(result.achievement,1);
 assert.equal(result.physicalOutput,140); assert.equal(result.physicalCapacity,140);
});
test('target achievement uses persisted worker output when formula explicitly requests it',()=>{
 const result=calculateProductionRates({adjustedOutput:20,enteredOutput:20,actualTime:4,standard:10,factor:1,applyTrainingPercent:1,outputPerHourFormula:'ENTERED_OUTPUT_DIV_ACTUAL_TIME',achievementFormula:'OUTPUT_DIV_PLANNED_OUTPUT',hasMachinePerformance:false,asNumber:Number});
 assert.equal(result.achievement,0.5);
});
test('unknown NG is not zero NG',()=>{
 assert.equal(calculateProductionNgRate({formula:'NG_DIV_ENTERED_OUTPUT',enteredOutput:20,allNg:null}),null);
});
