'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizeApprovedReportPatch}=require('../utils/approvedReportEditData');
test('K2 approved patch keeps independent F and legacy behavior',()=>{
 const before={process_id:5,total_time:5,actual_time:4,deduction_time:2,extra_data:'{"k2_shortage_hours":1,"note":"retain"}'};
 assert.deepEqual(normalizeApprovedReportPatch({note:'edit'},before,false),{note:'edit'});
 const patch=normalizeApprovedReportPatch({actual_time:4,deductions:[{hours:2}],extra_data:{k2_shortage_hours:0}},before,false);
 assert.equal(patch.total_time,4);assert.equal(patch.deduction_time,2);assert.deepEqual(patch.extra_data,{k2_shortage_hours:0,note:'retain'});
 assert.throws(()=>normalizeApprovedReportPatch({extra_data:{k2_shortage_hours:null}},before,false));
 assert.equal(normalizeApprovedReportPatch({actual_time:4,deductions:[{hours:2}]},{...before,extra_data:{}},false).total_time,6);
});
