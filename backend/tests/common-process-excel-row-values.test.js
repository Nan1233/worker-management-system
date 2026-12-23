'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCommonProcessExcelRowValues } = require('../services/commonProcessExcelRowValues');

test('Excel row values preserve worker identity, hours, production and NG', () => {
  const values = buildCommonProcessExcelRowValues({ worker_code: '599', full_name: 'Worker', shift: 'A',
    total_time: 8, actual_time: 7, deduction_time: 1, actual_output: 100,
    tt_ok: 95, tt_ng: 5, standard_output: 10, training_percent: 100,
    work_date: '2026-11-10' }, [], [], 0);
  assert.equal(values.length, 53);
  assert.equal(values[0], 1);
  assert.equal(values[1], '599');
  assert.equal(values[5], 1);
  assert.equal(values[6], 8);
  assert.equal(values[7], 7);
  assert.equal(values[27], 70);
  assert.equal(values[28], 100);
  assert.equal(values[29], 100 / 70);
  assert.equal(values[33], 5);
});

test('GC Excel detail blocks remain fixed width with empty type catalogs', () => {
  const values = buildCommonProcessExcelRowValues({ process_code: 'GC', actual_output: 10,
    tt_ok: 10, tt_ng: 0, actual_time: 1, standard_output: 10 }, [], [], 0);
  assert.equal(values.length, 53);
  assert.equal(values[25], null);
  assert.equal(values[51], 10);
  assert.equal(values[52], 0);
});


test('non-GC Excel rows keep product and NG totals in template columns with sparse catalogs', () => {
  const values = buildCommonProcessExcelRowValues({ process_code: 'MAI', product_name: 'SP-1',
    actual_output: 20, tt_ok: 18, tt_ng: 2, standard_output: 10,
    excelExportTimes: { totalHours: 2, actualHours: 2, deductionHours: 0, deductions: [] }
  }, [], [], 2);
  assert.equal(values.length, 53);
  assert.equal(values[0], 3);
  assert.equal(values[25], null);
  assert.equal(values[26], 'SP-1');
  assert.equal(values[27], 20);
  assert.equal(values[28], 20);
  assert.equal(values[33], 2);
  assert.equal(values[34], 0.1);
  assert.equal(values[50], null);
  assert.equal(values[51], 18);
  assert.equal(values[52], 2);
});

test('approved zero output is not replaced by OK plus NG during re-export', () => {
  const report = {
    process_code: 'MAI', actual_output: 0, tt_ok: 9, tt_ng: 1,
    standard_output: 10, training_percent_snapshot: 100,
    excelExportTimes: { totalHours: 2, actualHours: 2, deductionHours: 0, deductions: [] }
  };
  const first = buildCommonProcessExcelRowValues(report, [], [], 0);
  const exportedAgain = buildCommonProcessExcelRowValues({ ...report }, [], [], 0);
  assert.equal(first[28], 0);
  assert.equal(first[29], 0);
  assert.deepEqual(exportedAgain, first);
});

test('approved historical training snapshot wins over mutable worker percentage', () => {
  const report = {
    actual_output: 20, tt_ok: 20, tt_ng: 0, standard_output: 10,
    training_percent_snapshot: 50, training_percent: 100,
    excelExportTimes: { totalHours: 2, actualHours: 2, deductionHours: 0, deductions: [] }
  };
  const values = buildCommonProcessExcelRowValues(report, [], [], 0);
  assert.equal(values[5], 0.5);
  assert.equal(values[29], 0.5);
});

test('GC Excel leaves unknown physical time, standard and achievement blank, not invented zero',()=>{
 const values=buildCommonProcessExcelRowValues({process_code:'GC',operation_mode:'MACHINE',machineLines:[],actual_output:5,standard_output:10},[],[],0);
 assert.equal(values[6],null);
 assert.equal(values[7],null);
 assert.equal(values[27],null);
 assert.equal(values[29],null);
});

// Newly inherited Integration contracts, written as source-only regression cases.
test('CAN monthly Excel uses saved kg quantity with no extra training multiplier', () => {
  const row = buildCommonProcessExcelRowValues({ process_code: 'CAN', process_id: 8,
    total_time: 2, actual_time: 2, deduction_time: 0,
    standard_output: 10, training_percent_snapshot: 40,
    actual_output: 10.25, tt_ok: 10, tt_ng: 0.25
  }, [], [], 0);
  assert.equal(row.length, 53);
  assert.equal(row[5], 0.4);
  assert.equal(row[27], 20);
  assert.equal(row[28], 10.25);
  assert.equal(row[29], 10.25 / 20);
});

test('EP monthly Excel uses saved whole-piece output with no extra training multiplier', () => {
  const row = buildCommonProcessExcelRowValues({ process_code: 'EP', process_id: 7,
    total_time: 2, actual_time: 2, deduction_time: 0,
    standard_output: 10, training_percent_snapshot: 50,
    actual_output: 15, tt_ok: 14, tt_ng: 1
  }, [], [], 0);
  assert.equal(row[27], 20);
  assert.equal(row[28], 15);
  assert.equal(row[29], 0.75);
});

test('XLBV with no approved saved mapping leaves planned output unavailable', () => {
  const row = buildCommonProcessExcelRowValues({ process_code: 'XLBV', process_id: 6,
    total_time: 8, actual_time: 8, standard_output: 100,
    training_percent_snapshot: 100, actual_output: 800, tt_ok: 800, tt_ng: 0
  }, [], [], 0);
  assert.equal(row[27], null);
  assert.equal(row[28], 800);
  assert.equal(row[29], null);
});

test('GC MACHINE without worker machine lines leaves parent and physical snapshots out of Excel',()=>{
 const report={process_code:'GC',operation_mode:'MACHINE',machineLines:[],total_time:12,actual_time:0,
  actual_output:700,tt_ok:690,tt_ng:10,standard_output:100,training_percent_snapshot:100,
  machinePerformance:{machine_count:1,maximum_output:800}};
 const values=buildCommonProcessExcelRowValues(report,[],[],0);
 for(const i of [6,7,9,27,28,29,32,33,34,51,52]) assert.equal(values[i],null,i);
});

test('approved MAI DO Excel preserves missing historical standard and training as unknown',()=>{
 for(const process_code of ['MAI','DO']){
  const base={process_code,status:'approved',operation_mode:'MANUAL',actual_time:2,
    actual_output:180,tt_ok:175,tt_ng:5,standard_output:100,training_percent_snapshot:80};
  for(const patch of [{standard_output:null},{training_percent_snapshot:null},{training_percent_snapshot:110}]){
   const row=buildCommonProcessExcelRowValues({...base,...patch},[],[],0);
   assert.equal(row[27],null,process_code);
   assert.equal(row[29],null,process_code);
  }
  const noOutput=buildCommonProcessExcelRowValues({...base,actual_output:null},[],[],0);
  assert.equal(noOutput[28],null);
  assert.equal(noOutput[29],null);
  const valid=buildCommonProcessExcelRowValues(base,[],[],0);
  assert.equal(valid[27],160);
  assert.equal(valid[28],180);
  assert.equal(valid[29],180/160);
 }
});

test('approved K1 K2 Excel matches monthly worker plan from saved training',()=>{
 for(const process_code of ['K1','K2']){
  const base={process_code,status:'approved',total_time:3,actual_time:2,deduction_time:1,
    standard_output:100,training_percent_snapshot:50,actual_output:80,tt_ok:78,tt_ng:2};
  const values=buildCommonProcessExcelRowValues(base,[],[],0);
  assert.equal(values[5],0.5);
  assert.equal(values[27],100);
  assert.equal(values[28],80);
  assert.equal(values[29],0.8);
  for(const patch of [{standard_output:null},{training_percent_snapshot:null},{training_percent_snapshot:120}]){
   const missing=buildCommonProcessExcelRowValues({...base,...patch},[],[],0);
   assert.equal(missing[27],null,process_code);
   assert.equal(missing[29],null,process_code);
  }
 }
});

test('approved MAI DO Excel never uses prepared physical-machine hours as worker net time',()=>{
 for(const process_code of ['MAI','DO']){
  const row=buildCommonProcessExcelRowValues({process_code,status:'approved',operation_mode:'MACHINE',
   total_time:8,actual_time:6,deduction_time:1,standard_output:100,
   training_percent_snapshot:50,actual_output:300,tt_ok:300,tt_ng:0,
   machinePerformance:{machine_count:1,maximum_output:9000},
   excelExportTimes:{hasMachine:true,totalHours:12,actualHours:11,deductionHours:1,deductions:[]}},[],[],0);
  assert.equal(row[6],8);
  assert.equal(row[7],6);
  assert.equal(row[9],1);
  assert.equal(row[27],300);
  assert.equal(row[28],300);
  assert.equal(row[29],1);
 }
});


test('approved K1 K2 Excel uses saved worker time, never prepared physical event time',()=>{
 for(const process_code of ['K1','K2']){
  const row=buildCommonProcessExcelRowValues({process_code,status:'approved',operation_mode:'MACHINE',
   total_time:8,actual_time:6,deduction_time:2,standard_output:100,
   training_percent_snapshot:50,actual_output:300,tt_ok:299,tt_ng:1,
   machineLines:[{machine_event_id:99,machine_time_hours:12}],
   excelExportTimes:{hasMachine:true,totalHours:12,actualHours:11,deductionHours:1,deductions:[]}},[],[],0);
  assert.equal(row[6],8);
  assert.equal(row[7],6);
  assert.equal(row[9],2);
  assert.equal(row[27],300);
  assert.equal(row[29],1);
  const missing=buildCommonProcessExcelRowValues({process_code,status:'approved',
   actual_time:null,total_time:null,deduction_time:null,standard_output:100,
   training_percent_snapshot:50,actual_output:300,
   excelExportTimes:{totalHours:12,actualHours:11,deductionHours:1}},[],[],0);
  assert.equal(missing[7],null);
  assert.equal(missing[27],null);
  assert.equal(missing[29],null);
 }
});
