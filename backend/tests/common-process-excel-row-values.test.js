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

test('GC PRODUCT Excel achievement uses the configured training-adjusted plan', () => {
  for (const [training, plan] of [[50, 200], [80, 320], [100, 400]]) {
    const values = buildCommonProcessExcelRowValues({ process_code: 'GC', actual_output: 200,
      tt_ok: 185, tt_ng: 15, actual_time: 4, total_time: 5, deduction_time: 1,
      standard_output: 100, training_percent_snapshot: training,
      excelExportTimes: { totalHours: 5, actualHours: 4, deductionHours: 1, deductions: [] }
    }, [], [], 0, { achievement_formula: 'OUTPUT_DIV_PLANNED_OUTPUT' });
    assert.equal(values[27], plan);
    assert.equal(values[28], 200);
    assert.equal(values[29], 200 / plan);
    assert.equal(values[31], 100);
  }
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

test('CAN and EP common workbook achievement uses historical rate and productive hours without training multiplier',()=>{
 for(const process_code of ['CAN','EP']){const actual=process_code==='CAN'?12.5:15;const row=buildCommonProcessExcelRowValues({process_code,actual_output:actual,standard_output:10,training_percent_snapshot:50,total_time:3,actual_time:2,deduction_time:1,excelExportTimes:{totalHours:3,actualHours:2,deductionHours:1,deductions:[]}},[],[],0);assert.deepEqual(row.slice(27,30),[20,actual,actual/20]);}
});

test('export deduplicates GC parent IDs without collapsing distinct machine runs',()=>{
 const {prepareCommonProcessExcelReports}=require('../services/commonProcessExcelReportPreparation');
 const base={id:101,process_code:'GC',work_date:'2026-12-01',worker_code:'SYNTH',machineLines:[{id:1,machine_code:'M1',product_code:'P1',machine_time_hours:1,ok_quantity:10},{id:2,machine_code:'M2',product_code:'P2',machine_time_hours:1,ok_quantity:20}]};
 const rows=prepareCommonProcessExcelReports([base,structuredClone(base),{...base,id:102,machineLines:[{...base.machineLines[0],id:3}]}]);
 assert.deepEqual(rows.map(r=>[r.id,r._gcMachineLineId,r.actual_output]),[[101,1,10],[101,2,20],[102,3,10]]);
});


test('EP historical parent hours override stale physical export times, including ID-only reports',()=>{
 const {resolveReportExportTimes}=require('../services/commonProcessExportTimes');
 const desktop=require('../../desktop/electron/productionCalculationEngine.cjs');
 for(const identity of [{process_code:'EP'},{process_id:7}]){
  const report={...identity,total_time:3,actual_time:2,deduction_time:1,standard_output:10,training_percent_snapshot:50,tt_ok:14,tt_ng:1,actual_output:15,machine_no:'M1',machineAccounting:{grossHours:8,netHours:7,deductionHours:1},machinePerformance:{machine_count:1,maximum_output:80,counted_output:15},excelExportTimes:{totalHours:8,actualHours:7,deductionHours:1,deductions:[]}};
  const times=resolveReportExportTimes(report);assert.deepEqual([times.totalHours,times.actualHours,times.deductionHours],[3,2,1]);
  const row=buildCommonProcessExcelRowValues(report,[],[],0);assert.deepEqual(row.slice(27,30),[20,15,.75]);
  const metrics=desktop.calculateProductionMetrics(report);assert.deepEqual([metrics.plannedOutput,metrics.adjustedOutput,metrics.achievement],[20,15,.75]);
 }
});


test('CAN EP zero or missing approved worker plan remains unavailable, never physical fallback',()=>{
 for(const process_id of [7,8]){
  const base={process_id,total_time:8,actual_time:0,standard_output:10,actual_output:12,machineAccounting:{grossHours:8,netHours:7,deductionHours:1}};
  assert.deepEqual(buildCommonProcessExcelRowValues(base,[],[],0).slice(27,30),[0,12,null]);
  assert.deepEqual(buildCommonProcessExcelRowValues({...base,actual_time:null},[],[],0).slice(27,30),[null,12,null]);
  assert.deepEqual(buildCommonProcessExcelRowValues({...base,actual_time:2,standard_output:null},[],[],0).slice(27,30),[null,12,null]);
 }
});

test('XLBV generic export retains saved pieces and leaves unverified plan blank',()=>{
 for(const identity of [{process_code:'XLBV'},{process_id:6}]){
 const report={...identity,actual_output:12,tt_ok:10,tt_ng:2,standard_output:100,training_percent_snapshot:50,excelExportTimes:{totalHours:3,actualHours:2,deductionHours:1,deductions:[]}};
 const row=buildCommonProcessExcelRowValues(report,[],[],0);
 assert.equal(row.length,53);assert.deepEqual(row.slice(27,30),[null,12,null]);assert.deepEqual(row.slice(32,35),[10,2,2/12]);assert.equal(row[10],null);
 const missing=buildCommonProcessExcelRowValues({...report,actual_output:null,tt_ok:1.25},[],[],0);assert.equal(missing[28],null);assert.equal(missing[32],null);
 }
});
