'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildCommonProcessExcelRowValues}=require('../services/commonProcessExcelRowValues');
const base={process_code:'SX3',process_id:9,work_date:'2026-12-18',standard_output:100,actual_time:2,training_percent_snapshot:100,actual_output:40,tt_ok:40,tt_ng:0,excelExportTimes:{totalHours:2,actualHours:2,deductionHours:0,deductions:[]}};
const row=patch=>buildCommonProcessExcelRowValues({...base,...patch},[],[],0);
test('SX3 legacy workbook keeps valid plan ratio distinct from missing output',()=>{
 assert.equal(row({})[11+require('../services/commonProcessExcelColumns').MAX_DEDUCTIONS+3],0.2);
 assert.equal(row({actual_output:0})[11+require('../services/commonProcessExcelColumns').MAX_DEDUCTIONS+3],0);
 assert.equal(row({actual_output:null})[11+require('../services/commonProcessExcelColumns').MAX_DEDUCTIONS+3],null);
 assert.equal(row({standard_output:null})[11+require('../services/commonProcessExcelColumns').MAX_DEDUCTIONS+3],null);
});
