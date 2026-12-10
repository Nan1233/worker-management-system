'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {shortageHours,validateK2Hours,countedNg}=require('../../shared/inspectionK2Workbook.cjs');
test('K2 F is independently stored; zero is not missing and invalid inputs are rejected',()=>{
 const r={total_time:5,actual_time:4,deduction_time:2,extra_data:{k2_shortage_hours:1}};
 assert.deepEqual(validateK2Hours(r),{legacy:false,valid:true});
 assert.equal(validateK2Hours({...r,actual_time:3}).valid,false);
 assert.deepEqual(shortageHours('{}'),{present:false,valid:true,value:null});
 assert.deepEqual(shortageHours('{"k2_shortage_hours":0}'),{present:true,valid:true,value:0});
 assert.equal(validateK2Hours({...r,actual_time:5,extra_data:{k2_shortage_hours:0}}).valid,true);
 for(const x of [null,'',false,-1,13,'1'])assert.equal(shortageHours({k2_shortage_hours:x}).valid,false);
});
test('K2 counted NG excludes only CE and CH, retains CF and CG and all source details',()=>{
 const rows=[{defect_name:'Tái đi CVN',quantity:8},{defect_name:'KQD',quantity:4},{defect_name:'THIẾU LIỆU',quantity:5},{defect_name:'CHỜ XLBV',quantity:3},{defect_name:'Synthetic normal NG',quantity:7}];
 assert.equal(countedNg(rows),15);assert.equal(rows.reduce((s,r)=>s+r.quantity,0),27);
 assert.equal(countedNg([{defect_name:'KQD khác',quantity:2}]),2);
});

test('K2 explicit metadata rejects malformed JSON and missing/empty time inputs',()=>{
 for(const extra_data of ['{','null','[]','""',false])assert.equal(validateK2Hours({extra_data}).valid,false);
 for(const field of ['total_time','actual_time','deduction_time'])for(const value of [null,'',false]){
  assert.equal(validateK2Hours({...{total_time:5,actual_time:4,deduction_time:2,extra_data:{k2_shortage_hours:1}},[field]:value}).valid,false);
 }
});
test('K2 validated submit payload and authoritative child totals preserve excluded detail',()=>{
 const {validateProductionReport}=require('../utils/reportValidation');
 const {buildProductionTempReportPayload}=require('../services/productionTempReportPayloadService');
 const {validateChildTotals}=require('../domain/productionTempChildTotals');
 const defects=[['Tái đi CVN',8],['KQD',4],['THIẾU LIỆU',5],['CHỜ XLBV',3],['Normal',7]].map(([defect_name,quantity],i)=>({defect_type_id:i+1,defect_name,quantity}));
 const deductions=[{deduction_type_id:1,hours:2}];
 const r={process_id:5,process_code:'K2',work_date:'2026-12-01',shift:'A',operation_mode:'MANUAL',product_name:'SYNTH',total_time:5,actual_time:4,deduction_time:2,standard_output:100,tt_ok:185,tt_ng:15,actual_output:200,extra_data:{k2_shortage_hours:1},defects,deductions};
 const validation=validateProductionReport(r,{enforceBackDate:false});assert.equal(validation.valid,true,JSON.stringify(validation.errors));
 const data=buildProductionTempReportPayload({requestBody:r,validation,machineValidation:{lines:[]},masterValidation:{processCode:'K2',authoritativeDefects:defects,productCode:'SYNTH',standardOutput:100},extraDataInput:r.extra_data,workerId:1,processId:5,operationMode:'MANUAL',clientRequestId:'synthetic'});
 assert.deepEqual([data.total_time,data.actual_time,data.deduction_time,data.tt_ng,data.actual_output,data.extra_data.k2_shortage_hours],[5,4,2,15,200,1]);
 assert.doesNotThrow(()=>validateChildTotals(data,defects,deductions));
 assert.throws(()=>validateChildTotals({...data,tt_ng:27},defects,deductions));
 assert.throws(()=>validateChildTotals({...data,process_id:4},defects,deductions));
 assert.equal(validateProductionReport({...r,extra_data:{}},{enforceBackDate:false}).valid,false);
 assert.equal(validateProductionReport({...r,process_id:4},{enforceBackDate:false}).valid,false);
});

test('K2 approved patch preserves independent shortage and legacy edits remain unchanged',()=>{
 const {normalizeApprovedReportPatch}=require('../utils/approvedReportEditData');
 const before={process_id:5,total_time:5,actual_time:4,deduction_time:2,extra_data:'{"k2_shortage_hours":1,"note":"retain"}'};
 assert.deepEqual(normalizeApprovedReportPatch({note:'edit'},before,false),{note:'edit'});
 const patch=normalizeApprovedReportPatch({actual_time:4,deductions:[{hours:2}],extra_data:{k2_shortage_hours:0}},before,false);
 assert.equal(patch.total_time,4);assert.equal(patch.deduction_time,2);assert.deepEqual(patch.extra_data,{k2_shortage_hours:0,note:'retain'});
 assert.throws(()=>normalizeApprovedReportPatch({extra_data:{k2_shortage_hours:null}},before,false));
 assert.equal(normalizeApprovedReportPatch({actual_time:4,deductions:[{hours:2}]},{...before,extra_data:{}},false).total_time,6);
});
