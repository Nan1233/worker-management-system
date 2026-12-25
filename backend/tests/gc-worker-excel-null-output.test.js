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


test('GC worker Excel preserves missing standard and rounds valid line plan',()=>{
 for(const [standard_output,expected] of [[null,null],[-1,null],[0,0],[101,51]]){
  const [row]=buildGcWorkerRows({operation_mode:'MACHINE',training_percent:100,machineLines:[{machine_time_hours:0.5,deduction_time_hours:0,standard_output,ok_quantity:10,ng_quantity:0}]});
  assert.equal(row.standard,expected);
  assert.equal(row.tt,10);
 }
});


test('GC worker Excel prefers immutable training including zero and preserves legacy fallback',()=>{
 for(const [snapshot,expected] of [[50,100],[0,0],[null,200]]){
  const [row]=buildGcWorkerRows({operation_mode:'MACHINE',training_percent:100,training_percent_snapshot:snapshot,machineLines:[{machine_time_hours:2,deduction_time_hours:0,standard_output:100,ok_quantity:10,ng_quantity:0}]});
  assert.equal(row.standard,expected);
 }
});

test('GC worker Excel never rounds invalid fractional saved line output into a whole piece', () => {
  for (const [ok, ng] of [[1.5, 0], [1, 0.5], [-1, 0], [null, 1]]) {
    const [row] = buildGcWorkerRows({ operation_mode: 'MACHINE', training_percent_snapshot: 100,
      machineLines: [{ machine_time_hours: 2, deduction_time_hours: 0,
        standard_output: 100, ok_quantity: ok, ng_quantity: ng }] });
    assert.equal(row.tt, null);
  }
});
