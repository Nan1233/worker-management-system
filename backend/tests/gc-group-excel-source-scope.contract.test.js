'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const files=['monthlyExcelService.js','processExcelExportService.js','bulkCompanyExcelDataService.js'];
test('all three Excel data sources join group attendance only for GC machine rows',()=>{
 for(const name of files){
  const source=fs.readFileSync(path.join(__dirname,'../services',name),'utf8');
  const join=source.split('\n').find(line=>line.includes('LEFT JOIN gc_worker_report_groups wg ON'));
  assert.ok(join,'missing GC group join: '+name);
  for(const part of ["p.process_code", "'GC'", "pr.operation_mode", "'MACHINE'",'wg.worker_id=pr.worker_id','wg.process_id=pr.process_id','wg.work_date=pr.work_date','wg.shift=pr.shift','wg.gc_group_request_id=BINARY JSON_UNQUOTE']){
   assert.ok(join.includes(part),name+' missing '+part);
  }
  assert.ok(source.includes('wg.worker_total_hours AS worker_group_total_hours'));
  assert.ok(source.includes('wg.worker_deduction_hours AS worker_group_deduction_hours'));
 }
});
