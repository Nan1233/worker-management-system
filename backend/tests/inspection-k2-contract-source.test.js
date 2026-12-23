'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {shortageHours,validateK2Hours,countedNg}=require('../../shared/inspectionK2Workbook.cjs');
test('K2 metadata distinguishes zero, null and legacy; shortage independent of deduction',()=>{
 const row={total_time:4,actual_time:4,deduction_time:2};
 assert.deepEqual(shortageHours({k2_shortage_hours:0}),{present:true,valid:true,value:0});
 assert.equal(validateK2Hours({...row,extra_data:{k2_shortage_hours:0}}).valid,true);
 assert.equal(validateK2Hours({...row,extra_data:{k2_shortage_hours:null}}).valid,false);
 assert.deepEqual(validateK2Hours({...row,extra_data:{}}),{legacy:true,valid:true});
});
test('K2 counted NG uses catalogue identity rather than submitted names',()=>{
 const catalogue=new Map([[1,'KQD'],[2,'Tái đi CVN'],[3,'Normal']]);
 const input=[{defect_type_id:1,defect_name:'Normal',quantity:8},{defect_type_id:2,defect_name:'Normal',quantity:4},{defect_type_id:3,defect_name:'KQD',quantity:15}];
 const authoritative=input.map(d=>({...d,defect_name:catalogue.get(d.defect_type_id)}));
 assert.equal(countedNg(authoritative),15);
 assert.equal(authoritative.reduce((s,d)=>s+d.quantity,0),27);
});
