'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createMachineLineValidator}=require('../services/machineLineValidationService');
test('EP rejects missing or invalid machine hours before querying masters',async()=>{
 const validate=createMachineLineValidator({query:async()=>{throw Error('unexpected database read');},standardResolver:{}});
 for(const processId of [7,60003]){
  const line={machine_code:'EP01',product_code:'P',ok_quantity:3,ng_quantity:0,actual_time_hours:7,machine_time_hours:8,deduction_time_hours:1,deductions:[{hours:1}],defects:[]};
  for(const field of ['actual_time_hours','machine_time_hours','deduction_time_hours'])for(const value of [null,undefined,'',' ',-1,true]){
   const result=await validate({processId,machineLines:[{...line,[field]:value}]});
   assert.equal(result.valid,false);assert.ok(Object.keys(result.errors).some(k=>k.includes('time_hours')));
  }
  for(const value of [null,undefined,'',-1,true]){
   const result=await validate({processId,machineLines:[{...line,deductions:[{hours:value}]}]});
   assert.equal(result.valid,false);assert.ok(result.errors['machine_lines.0.deductions']);
  }
 }
});
