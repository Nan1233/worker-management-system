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

test('approved edit caller uses official K2 names before validation and persists normalized metadata',()=>{
 const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'../services/approvedReportEditService.js'),'utf8');
 const catalogue=source.indexOf('SELECT id, defect_name FROM defect_types WHERE process_id=?');
 const counted=source.indexOf('payload.tt_ng = countedNg(');
 const validation=source.indexOf('const validation = validateProductionReport(payload');
 assert.ok(catalogue>=0 && catalogue<counted && counted<validation);
 assert.match(source,/defect_name: names\.get\(Number\(item\.defect_type_id\)\)/);
 assert.match(source,/explicitK2 \? \{ ttOk: validation\.normalized\.tt_ok, totalNg: validation\.normalized\.tt_ng/);
 assert.match(source,/if \(explicitK2 && Object\.hasOwn\(normalizedPatch, 'extra_data'\)\) \{\s*updateColumns\.push\('extra_data=\?'\);\s*updateValues\.push\(JSON\.stringify\(normalizedPatch\.extra_data\)\)/);
 assert.match(source,/else payload\.tt_ng = before\.tt_ng/);
 assert.match(source,/for \(const item of validation\.normalized\.defects\)/);
});
