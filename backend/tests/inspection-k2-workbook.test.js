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

test('K2 machine submit validates independent F and authoritative NG, preserving legacy and K1', async () => {
 const {validateProductionReport}=require('../utils/reportValidation');
 const {createMachineLineValidator}=require('../services/machineLineValidationService');
 const {buildProductionTempReportPayload}=require('../services/productionTempReportPayloadService');
 const {validateChildTotals}=require('../domain/productionTempChildTotals');
 const catalogue=[['Tái đi CVN',8],['KQD',4],['THIẾU LIỆU',5],['CHỜ XLBV',3],['Normal',7]].map(([defect_name,quantity],i)=>({id:i+1,defect_code:'D'+i,defect_name,quantity}));
 const defects=catalogue.map(({id,quantity})=>({defect_type_id:id,quantity}));
 const deductions=[{deduction_type_id:1,hours:2}];
 const line={machine_code:'SYNTH-M',product_code:'SYNTH',machine_time_hours:5,actual_time_hours:4,deduction_time_hours:2,ok_quantity:185,ng_quantity:15,defects,deductions};
 const r={process_id:5,process_code:'K2',work_date:'2026-12-01',shift:'A',operation_mode:'MACHINE',product_name:'SYNTH',total_time:5,actual_time:4,deduction_time:2,standard_output:100,tt_ok:0,tt_ng:0,actual_output:0,extra_data:{k2_shortage_hours:1},machine_lines:[line]};
 const validation=validateProductionReport(r,{enforceBackDate:false});
 assert.equal(validation.valid,true,JSON.stringify(validation.errors));
 assert.equal(validateProductionReport({...r,machine_lines:[{...line,machine_time_hours:6}]},{enforceBackDate:false}).valid,false);
 assert.equal(validateProductionReport({...r,machine_lines:[line,line]},{enforceBackDate:false}).valid,false);
 const validate=createMachineLineValidator({
  query:async(sql,params)=>{
   if(sql.includes('FROM machines'))return [{id:1,machine_code:'SYNTH-M',process_code:Number(params[0])===5?'K2':'K1'}];
   if(sql.includes('FROM defect_types'))return catalogue;
   if(sql.includes('FROM deduction_types'))return [{id:1,deduction_code:'E',deduction_name:'Synthetic deduction'}];
   throw Error(sql);
  },
  standardResolver:{resolveStandard:async()=>({productCode:'SYNTH',standardOutput:100,source:'MACHINE'})}
 });
 const run=(report,lines=report.machine_lines)=>validate({processId:report.process_id,machineLines:lines,report,workDate:report.work_date});
 const result=await run(r);
 assert.equal(result.valid,true,JSON.stringify(result.errors));
 assert.deepEqual([result.lines[0].machine_time_hours,result.lines[0].actual_time_hours,result.lines[0].deduction_time_hours,result.totals.totalNg,result.totals.totalCounted],[5,4,2,15,200]);
 assert.equal(result.lines[0].defects.reduce((sum,d)=>sum+d.quantity,0),27);
 const data=buildProductionTempReportPayload({requestBody:r,validation,machineValidation:result,masterValidation:{processCode:'K2'},extraDataInput:r.extra_data,workerId:1,processId:5,operationMode:'MACHINE',clientRequestId:'synthetic'});
 assert.deepEqual([data.total_time,data.actual_time,data.deduction_time,data.standard_output,data.tt_ok,data.tt_ng,data.actual_output],[5,4,2,100,185,15,200]);
 assert.doesNotThrow(()=>validateChildTotals(data,result.lines[0].defects,result.lines[0].deductions));
 assert.equal(await run(r,[{...line,ng_quantity:27}]).then(x=>x.valid),false);
 assert.equal(await run(r,[{...line,deductions:[{deduction_type_id:1,hours:1}]}]).then(x=>x.valid),false);
 assert.equal(await run({...r,extra_data:{}}).then(x=>x.valid),false);
 assert.equal(await run({...r,process_id:4}).then(x=>x.valid),false);
 const legacy={...line,machine_time_hours:6,ng_quantity:27};
 for(const process_id of [4,5]){
  const old=await run({...r,process_id,extra_data:{}},[legacy]);
  assert.equal(old.valid,true,JSON.stringify(old.errors));
  assert.equal(old.lines[0].machine_time_hours,6);
 }
});

test('pending JSON persistence detects F zero, serializes it and preserves omitted metadata',()=>{
 const {pendingEditableValueChanged,pendingEditableSqlValue,omitUnsentCollections}=require('../utils/editPayload');
 const before={k2_shortage_hours:1}, after={k2_shortage_hours:0};
 assert.equal(pendingEditableValueChanged('extra_data',before,after),true);
 assert.equal(pendingEditableValueChanged('extra_data',JSON.stringify(after),after),false);
 assert.equal(pendingEditableValueChanged('extra_data',after,{k2_shortage_hours:1}),true);
 assert.equal(pendingEditableSqlValue('extra_data',after),'{"k2_shortage_hours":0}');
 assert.deepEqual(omitUnsentCollections({extra_data:after},{extra_data:after}),{extra_data:after});
 assert.equal(pendingEditableValueChanged('tt_ok',185,'185'),false);
});

test('K2 explicit read details never truncate excluded NG to counted total',()=>{
 const {mergeDefects}=require('../../shared/reportDetailNormalizer.cjs');
 const rows=[['Tái đi CVN',8],['KQD',4],['THIẾU LIỆU',5],['CHỜ XLBV',10]].map(([defect_name,quantity],i)=>({defect_type_id:i+1,defect_name,quantity}));
 for(const f of [0,1])for(const extra_data of [{k2_shortage_hours:f},JSON.stringify({k2_shortage_hours:f})]){
  const report={process_id:5,process_code:'K2',tt_ng:15,extra_data};
  for(const detail of [mergeDefects(report,rows),mergeDefects(report,[],[{defects:rows}])]){
   assert.equal(detail.reduce((sum,d)=>sum+d.quantity,0),27);assert.equal(countedNg(detail),15);
   assert.deepEqual(detail.map(d=>[d.defect_type_id,d.quantity]).sort((a,b)=>a[0]-b[0]),rows.map(d=>[d.defect_type_id,d.quantity]));
  }
 }
 for(const report of [{process_code:'K1',tt_ng:15,extra_data:{k2_shortage_hours:0}},{process_code:'K2',tt_ng:15,extra_data:{}}])assert.equal(mergeDefects(report,rows).reduce((sum,d)=>sum+d.quantity,0),15);
});
