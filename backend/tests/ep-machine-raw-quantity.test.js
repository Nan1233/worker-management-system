'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createMachineLineValidator}=require('../services/machineLineValidationService');
test('EP rejects raw missing, fractional and contradictory quantities before database reads',async()=>{
 const validate=createMachineLineValidator({query:async()=>{throw Error('unexpected database read');},standardResolver:{}});
 for(const processId of [7,60003]){
  const line={machine_code:'EP01',product_code:'P',ok_quantity:3,ng_quantity:0,defects:[]};
  for(const field of ['ok_quantity','ng_quantity'])for(const value of [null,undefined,'',' ',1.5,-1]){
   const result=await validate({processId,machineLines:[{...line,[field]:value}]});
   assert.equal(result.valid,false);assert.ok(result.errors['machine_lines.0.quantity']);
  }
  for(const value of [null,'',4,3.5]){
   const result=await validate({processId,machineLines:[{...line,actual_quantity:value}]});
   assert.equal(result.valid,false);assert.ok(result.errors['machine_lines.0.actual_quantity']);
  }
  const result=await validate({processId,machineLines:[{...line,defects:[{quantity:null}]}]});
  assert.equal(result.valid,false);assert.ok(result.errors['machine_lines.0.defects']);
 }
});
