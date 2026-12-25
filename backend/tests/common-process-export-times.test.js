'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveReportExportTimes } = require('../services/commonProcessExportTimes');

test('manual Excel report uses worker times and deductions', () => {
  assert.deepEqual(resolveReportExportTimes({ total_time: 8, actual_time: 7, deduction_time: 1,
    deductions: [{ hours: 1 }] }), {
    hasMachine: false, totalHours: 8, actualHours: 7, deductionHours: 1,
    deductions: [{ hours: 1 }]
  });
});

test('machine accounting snapshot is authoritative for export', () => {
  const times = resolveReportExportTimes({ operation_mode: 'MACHINE', deduction_time: 7,
    machineAccounting: { grossHours: 8, deductionHours: 1, netHours: 7, deductions: [{ deduction_code: 'SETUP', hours: 1 }] } });
  assert.equal(times.totalHours, 8);
  assert.equal(times.deductionHours, 1);
  assert.equal(times.actualHours, 7);
  assert.equal(times.deductions.length, 1);
});

test('legacy shared physical event is counted once, with deductions grouped', () => {
  const line = { machine_event_id: 42, excel_machine_time_hours: 8,
    deductions_json: JSON.stringify([{ deduction_type_id: 3, deduction_code: 'BREAK', hours: 1 }]) };
  const times = resolveReportExportTimes({ machineLines: [line, { ...line }] });
  assert.equal(times.totalHours, 8);
  assert.equal(times.deductionHours, 1);
  assert.equal(times.actualHours, 7);
  assert.equal(times.deductions[0].hours, 1);
});

test('legacy independent machine lines accumulate their physical hours', () => {
  const times = resolveReportExportTimes({ machineLines: [
    { machine_time_hours: 3, adjustment_minutes: 30 },
    { machine_time_hours: 4, deduction_time_hours: 1 }
  ] });
  assert.equal(times.totalHours, 7);
  assert.equal(times.deductionHours, 1.5);
  assert.equal(times.actualHours, 5.5);
});

test('GC legacy machine report without lines keeps physical duration unknown, not zero', () => {
  const times = resolveReportExportTimes({ process_code: 'GC', operation_mode: 'MACHINE', total_time: 8, actual_time: 7, machineLines: [] });
  assert.equal(times.totalHours, null);
  assert.equal(times.actualHours, null);
  assert.equal(times.deductionHours, null);
});
test('GC unknown physical event duration never falls back to worker participation', () => {
  const source={process_code:'GC',operation_mode:'MACHINE',machineLines:[{machine_event_id:99,machine_time_hours:6,excel_machine_time_hours:null}]};
  assert.equal(resolveReportExportTimes(source).totalHours,null);
  assert.equal(resolveReportExportTimes(source).actualHours,null);
  assert.equal(resolveReportExportTimes({...source,machineAccounting:{grossHours:null,netHours:null,deductionHours:null,deductions:[]}}).actualHours,null);
  assert.equal(resolveReportExportTimes({process_code:'MAI',operation_mode:'MACHINE',machineAccounting:{grossHours:null,netHours:null,deductionHours:null,deductions:[]}}).actualHours,0);
});

// Independent Integration contracts: approved time snapshots are not machine capacity.
test('K2 explicit shortage keeps saved worker W even with a linked machine event', () => {
  const r={process_code:'K2',operation_mode:'MACHINE',total_time:8,actual_time:6,
    deduction_time:0,extra_data:{k2_shortage_hours:2},machineLines:[{
      machine_event_id:71,excel_machine_time_hours:12,machine_time_hours:8
    }]};
  const actual=resolveReportExportTimes(r);
  assert.deepEqual([actual.totalHours,actual.actualHours,actual.deductionHours],[8,6,0]);
  assert.equal(actual.hasMachine,true);
});

test('SX3 missing saved work hours stay unknown despite machine line hours', () => {
  const r={process_code:'SX3',operation_mode:'MACHINE',total_time:8,actual_time:null,
    deduction_time:null,machineLines:[{machine_time_hours:12}]};
  const actual=resolveReportExportTimes(r);
  assert.equal(actual.totalHours,8);
  assert.equal(actual.actualHours,null);
  assert.equal(actual.deductionHours,null);
});

test('CAN EP missing worker snapshots do not inherit physical machine hours', () => {
  for(const code of ['CAN','EP']){
    const actual=resolveReportExportTimes({process_code:code,operation_mode:'MACHINE',
      total_time:8,actual_time:null,deduction_time:null,
      machineAccounting:{grossHours:12,netHours:11,deductionHours:1},
      machineLines:[{machine_time_hours:12}]});
    assert.equal(actual.totalHours,8,code);
    assert.equal(actual.actualHours,null,code);
    assert.equal(actual.deductionHours,null,code);
    assert.equal(actual.hasMachine,true,code);
  }
});

test('approved MAI DO worker time follows monthly summary saved W and legacy zero rule',()=>{
 for(const process_code of ['MAI','DO']){
  const base={process_code,status:'approved',operation_mode:'MACHINE',total_time:8,
   deduction_time:1,actual_time:6,machinePerformance:{machine_count:1,maximum_output:6000}};
  const saved=resolveReportExportTimes(base);
  assert.deepEqual([saved.totalHours,saved.actualHours,saved.deductionHours],[8,6,1]);
  assert.equal(resolveReportExportTimes({...base,actual_time:0}).actualHours,7);
  assert.equal(resolveReportExportTimes({...base,actual_time:null}).actualHours,null);
  assert.equal(resolveReportExportTimes({...base,actual_time:null,total_time:null}).actualHours,null);
  assert.equal(resolveReportExportTimes({...base,actual_time:0,total_time:0,deduction_time:0}).actualHours,0);
  assert.equal(resolveReportExportTimes({...base,operation_mode:'MANUAL',machinePerformance:null,actual_time:0}).actualHours,0);
 }
});
