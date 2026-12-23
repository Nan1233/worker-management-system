'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildGcWorkerRows}=require('../services/gcWorkerReportRows');
test('GC worker Excel preserves incomplete line quantities',()=>{
 for(const [ok_quantity,ng_quantity,expected] of [[100,null,null],[null,5,null],[100,0,100],[0,0,0]]){
  const [row]=buildGcWorkerRows({operation_mode:'MACHINE',training_percent:100,machineLines:[{machine_time_hours:2,standard_output:100,ok_quantity,ng_quantity}]});
  assert.equal(row.tt,expected);
 }
});
