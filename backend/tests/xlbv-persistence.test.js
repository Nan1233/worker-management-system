'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {KEY,prepare,validateStored}=require('../services/xlbvPersistence');
const row={process_id:6,actual_time:5,standard_output:100,training_percent_snapshot:50,actual_output:190,tt_ok:185,tt_ng:5,extra_data:{[KEY]:{version:'xlbv-v1',classification:'DIRECT',eligibleHours:4,maxReportHours:999,trainingFactor:1}}};
test('server-owned values and cap survive serialized persistence and edit',()=>{
 const extra=prepare(row,null,row.extra_data,{KTC_XLBV_MAX_REPORT_HOURS:'10'});
 assert.equal(extra[KEY].maxReportHours,10);assert.equal(extra[KEY].trainingFactor,.5);
 const saved={...row,extra_data:JSON.stringify(extra)};
 validateStored(saved);
 const updated=prepare({...saved,actual_time:6},saved,{}, {KTC_XLBV_MAX_REPORT_HOURS:'2'});
 assert.equal(updated[KEY].workerHours,6);assert.equal(updated[KEY].maxReportHours,10);
 validateStored({...saved,actual_time:6,extra_data:updated});
 assert.throws(()=>prepare({...saved,actual_time:3},saved,{}),{code:'INVALID_XLBV_MAPPING'});
 assert.throws(()=>validateStored({...saved,actual_time:3}),{code:'INVALID_XLBV_MAPPING'});
});
test('legacy untouched, non-direct quantities retained',()=>{
 assert.equal(prepare({...row,extra_data:{}}),undefined);
 const extra=prepare({...row,extra_data:{[KEY]:{version:'xlbv-v1',classification:'OUTSIDE',eligibleHours:0,description:'Outside'}}});
 assert.equal(extra[KEY].output,190);assert.equal(extra[KEY].ng,5);
});
