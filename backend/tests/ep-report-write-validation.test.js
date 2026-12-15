'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {validateProductionReport}=require('../utils/reportValidation');
const {validateChildTotals}=require('../domain/productionTempChildTotals');
const {getVietnamDateKey}=require('../utils/dateKey');
const identities=[{process_id:7},{process_id:60003},{process_code:' EP '}];
const base=()=>({work_date:getVietnamDateKey(),shift:'A',product_name:'EP-TEST',operation_mode:'MACHINE',machine_lines:[{machine_code:'EP01'}],total_time:8,actual_time:8,deduction_time:0,standard_output:10,actual_output:0,tt_ok:0,tt_ng:0,defects:[],deductions:[]});
test('EP write validation distinguishes required missing values from explicit zero',()=>{
 for(const identity of identities){
  assert.equal(validateProductionReport({...base(),...identity},{skipActualOutputFormula:true}).valid,true);
  for(const field of ['actual_output','tt_ok','tt_ng','deduction_time','total_time','actual_time','standard_output']){
   for(const value of [null,undefined,'','   ']){
    const result=validateProductionReport({...base(),...identity,[field]:value},{skipActualOutputFormula:true});
    assert.equal(result.valid,false,field);assert.ok(result.errors[field],field);
    assert.equal(result.normalized[field],null,field);
   }
  }
  for(const value of [-1,1.5,'1.5',true,'1e2']){
   for(const field of ['actual_output','tt_ok','tt_ng']) assert.ok(validateProductionReport({...base(),...identity,[field]:value}).errors[field],field);
  }
 }
});
test('EP parent TT matches OK plus NG even for machine submission with skip flag',()=>{
 for(const identity of identities){
  const data={...base(),...identity,actual_output:5,tt_ok:3,tt_ng:2,defects:[{defect_type_id:1,quantity:2}]};
  assert.equal(validateProductionReport(data,{skipActualOutputFormula:true}).valid,true);
  assert.ok(validateProductionReport({...data,actual_output:6},{skipActualOutputFormula:true}).errors.actual_output);
  assert.equal(validateProductionReport({...data,note:'updated'},{enforceBackDate:false}).valid,true);
  for(const value of [null,undefined,'',1.5,-1]){
   assert.ok(validateProductionReport({...data,defects:[{defect_type_id:1,quantity:value,value:2}]}).errors['defects.0.quantity']);
  }
  assert.equal(validateProductionReport({...data,defects:[{defect_type_id:1,value:2}]}).valid,true);
 }
});
test('EP resolved child totals reject missing and fractional NG, preserve zero and enforce equality',()=>{
 for(const identity of identities){
  const data={...identity,deduction_time:0};
  assert.doesNotThrow(()=>validateChildTotals({...data,tt_ng:0},[],[]));
  assert.doesNotThrow(()=>validateChildTotals({...data,tt_ng:2},[{quantity:2}],[]));
  for(const value of [null,undefined,'',' ',1.5,-1]){
   assert.throws(()=>validateChildTotals({...data,tt_ng:value},[],[]),{code:'NG_DETAIL_QUANTITY_INVALID'});
   assert.throws(()=>validateChildTotals({...data,tt_ng:0},[{quantity:value}],[]),{code:'NG_DETAIL_QUANTITY_INVALID'});
  }
  assert.throws(()=>validateChildTotals({...data,tt_ng:2},[{quantity:1}],[]),{code:'NG_DETAIL_TOTAL_MISMATCH'});
 }
});
test('known non-EP process identity remains authoritative over a conflicting code',()=>{
 const result=validateProductionReport({...base(),process_id:8,process_code:'EP',actual_output:1.25,tt_ok:1.25,tt_ng:0},{skipActualOutputFormula:true});
 assert.equal(result.valid,true);
});
