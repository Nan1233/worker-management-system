'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
function load(name){return fs.readFileSync(path.join(__dirname,'../services',name),'utf8');}
test('bulk Desktop export includes independent GC worker group hours on exact group scope',()=>{
 const bulk=load('bulkCompanyExcelDataService.js');
 assert.match(bulk,/wg\.worker_total_hours AS worker_group_total_hours/);
 assert.match(bulk,/wg\.worker_deduction_hours AS worker_group_deduction_hours/);
 for(const dimension of ['worker_id','process_id','work_date','shift'])
  assert.ok(bulk.includes('wg.'+dimension+'=pr.'+dimension),dimension);
 assert.match(bulk,/wg\.gc_group_request_id=BINARY JSON_UNQUOTE\(JSON_EXTRACT\(pr\.extra_data,'\$\.gc_group_request_id'\)\)/);
 assert.match(bulk,/p\.process_code='GC' AND UPPER\(COALESCE\(pr\.operation_mode,''\)\)='MACHINE'/);
 assert.match(bulk,/excel_machine_time_hours:/);
});
test('monthly and per-process exports retain the same group hour columns',()=>{
 for(const name of ['monthlyExcelService.js','processExcelExportService.js']){
  const code=load(name);
  assert.match(code,/worker_group_total_hours/);
  assert.match(code,/worker_group_deduction_hours/);
 }
});
