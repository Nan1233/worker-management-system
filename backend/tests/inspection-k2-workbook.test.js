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
