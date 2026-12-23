const test = require('node:test');
const assert = require('node:assert/strict');

const { buildGiaCongMachineAccounting, calculateGiaCongMachineNetHours } = require('../services/giaCongMachineAccounting');

test('GC machine accounting uses each physical machine event once and moves deductions to machine time', () => {
  const report = {
    machineLines: [
      {
        id: 101,
        machine_event_id: 9001,
        machine_time_hours: 8,
        deduction_time_hours: 1.5,
        deductions_json: JSON.stringify([
          { deduction_type_id: 7, deduction_code: 'CHO_HANG', deduction_name: 'Chờ hàng', hours: 1.5 }
        ])
      },
      {
        id: 102,
        machine_event_id: 9001,
        machine_time_hours: 8,
        deduction_time_hours: 0,
        deductions_json: '[]'
      }
    ]
  };

  const physicalEvents = new Map([
    [9001, { id: 9001, machine_time_hours: 8, physical_deduction_hours: 1.5 }]
  ]);

  const result = buildGiaCongMachineAccounting(report, physicalEvents);

  assert.equal(result.source, 'MACHINE_EVENT');
  assert.equal(result.grossHours, 8);
  assert.equal(result.deductionHours, 1.5);
  assert.equal(result.netHours, 6.5);
  assert.deepEqual(result.deductions, [], 'participant breakdown must not become physical breakdown');
});

test('GC machine accounting falls back to machine-line time when no physical event is linked', () => {
  const result = buildGiaCongMachineAccounting({
    machineLines: [
      {
        id: 201,
        machine_event_id: null,
        machine_time_hours: 7.5,
        deduction_time_hours: 0.5,
        deductions_json: JSON.stringify([
          { deduction_type_id: 8, deduction_code: 'BAO_DUONG', deduction_name: 'Bảo dưỡng', hours: 0.5 }
        ])
      }
    ]
  }, new Map());

  assert.equal(result.source, 'MACHINE_LINE');
  assert.equal(result.grossHours, 7.5);
  assert.equal(result.deductionHours, 0.5);
  assert.equal(result.netHours, 7);
});


test('GC machine accounting does not substitute worker time when machine lines are missing', () => {
  const result = buildGiaCongMachineAccounting({
    total_time: 4.5,
    actual_time: 3.5,
    deduction_time: 1,
    machineLines: [], operation_mode: 'MACHINE'
  }, new Map());

  assert.equal(result.source, 'MACHINE_DATA_MISSING');
  assert.equal(result.grossHours, null);
  assert.equal(result.deductionHours, null);
  assert.equal(result.netHours, null);
});

test('GC machine accounting does not substitute worker deduction when machine line has no deduction rows', () => {
  const result = buildGiaCongMachineAccounting({
    total_time: 4.5,
    actual_time: 3.5,
    deduction_time: 1,
    machineLines: [
      {
        id: 301,
        machine_event_id: null,
        machine_time_hours: 4.5,
        deduction_time_hours: 0,
        deductions_json: '[]'
      }
    ]
  }, new Map());

  assert.equal(result.source, 'MACHINE_LINE');
  assert.equal(result.grossHours, 4.5);
  assert.equal(result.deductionHours, 0);
  assert.equal(result.netHours, 4.5);
});

test('linked machine event missing from map does not fall back to worker participation time', () => {
  const result = buildGiaCongMachineAccounting({
    machineLines: [
      { id: 401, machine_event_id: 5555, machine_time_hours: 8, deduction_time_hours: 0, deductions_json: '[]' },
      { id: 402, machine_event_id: 5555, machine_time_hours: 8, deduction_time_hours: 0, deductions_json: '[]' }
    ]
  }, new Map());

  assert.equal(result.grossHours, null, 'missing physical event must not fall back to worker participation time');
  assert.equal(result.netHours, null);
  assert.equal(result.deductionHours, null);
  assert.equal(result.source, 'MACHINE_EVENT_MISSING');
});

test('monthly Excel delegates GC accounting to the canonical shared implementation', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(
    path.join(__dirname, '../services/monthlyExcelService.js'),
    'utf8'
  );
  assert.match(source, /require\(["']\.\/giaCongMachineAccounting["']\)/);
  assert.match(source, /buildSharedGiaCongMachineAccounting\(report, eventMap, context\)/);
  assert.match(source, /deduction_type_code:\s*item\.deduction_code/);
});

test('legacy single-line GC MACHINE report may use explicitly named machine deduction fields', () => {
  const result = buildGiaCongMachineAccounting({
    operation_mode: 'MACHINE',
    machineLines: [{
      id: 501,
      machine_event_id: null,
      machine_time_hours: 8,
      deduction_time_hours: 0,
      deductions_json: '[]'
    }],
    machineDeductionTime: 1.25,
    machineDeductions: []
  }, new Map());

  assert.equal(result.grossHours, 8);
  assert.equal(result.deductionHours, 1.25);
  assert.equal(result.netHours, 6.75);
});

test('explicit legacy machine deduction details are retained without using Worker deductions', () => {
  const result = buildGiaCongMachineAccounting({
    operation_mode: 'MACHINE',
    machineLines: [{
      id: 504,
      machine_event_id: null,
      machine_time_hours: 8,
      deduction_time_hours: 0,
      deductions_json: '[]'
    }],
    machineDeductionTime: 0.75,
    machineDeductions: [{
      deduction_type_id: 12,
      deduction_code: 'DUNG_MAY',
      deduction_name: 'Dừng máy',
      hours: 0.75
    }],
    deduction_time: 1.5,
    deductions: [{ deduction_type_id: 9, deduction_code: 'CHO_VIEC', deduction_name: 'Chờ việc', hours: 1.5 }]
  }, new Map());

  assert.equal(result.deductionHours, 0.75);
  assert.equal(result.netHours, 7.25);
  assert.deepEqual(result.deductions.map((item) => item.deduction_code), ['DUNG_MAY']);
});

test('report-level worker deduction rows are not projected onto machine time without explicit MACHINE mode', () => {
  const result = buildGiaCongMachineAccounting({
    operation_mode: 'WORKER',
    machineLines: [{
      id: 502,
      machine_event_id: null,
      machine_time_hours: 8,
      deduction_time_hours: 0,
      deductions_json: '[]'
    }],
    deduction_time: 1.25,
    deductions: [
      { deduction_type_id: 9, deduction_code: 'CHO_VIEC', deduction_name: 'Chờ việc', hours: 1.25 }
    ]
  }, new Map());

  assert.equal(result.grossHours, 8);
  assert.equal(result.deductionHours, 0);
  assert.equal(result.netHours, 8);
  assert.deepEqual(result.deductions, []);
});

test('single-line GC MACHINE report never converts Worker deductions into machine deductions', () => {
  const result = buildGiaCongMachineAccounting({
    operation_mode: 'MACHINE',
    machineLines: [{
      id: 503,
      machine_event_id: null,
      machine_time_hours: 8,
      deduction_time_hours: 0,
      deductions_json: '[]'
    }],
    deduction_time: 1.25,
    deductions: [{ deduction_type_id: 9, deduction_code: 'CHO_VIEC', deduction_name: 'Chờ việc', hours: 1.25 }]
  }, new Map());

  assert.equal(result.grossHours, 8);
  assert.equal(result.deductionHours, 0);
  assert.equal(result.netHours, 8);
  assert.deepEqual(result.deductions, []);
});

test('zero-hour deduction row on an earlier shared participant does not hide another participant deduction', () => {
  const result = buildGiaCongMachineAccounting({
    operation_mode: 'MACHINE',
    machineLines: [
      {
        id: 601,
        machine_event_id: 9601,
        machine_time_hours: 8,
        deduction_time_hours: 0,
        deductions_json: JSON.stringify([
          { deduction_type_id: 10, deduction_code: 'CHO_HANG', deduction_name: 'Chờ hàng', hours: 0 }
        ])
      },
      {
        id: 602,
        machine_event_id: 9601,
        machine_time_hours: 8,
        deduction_time_hours: 1.5,
        deductions_json: JSON.stringify([
          { deduction_type_id: 11, deduction_code: 'BAO_TRI', deduction_name: 'Bảo trì', hours: 1.5 }
        ])
      }
    ]
  }, new Map([[9601, { id: 9601, machine_time_hours: 8, physical_deduction_hours: 1.5 }]]));

  assert.equal(result.grossHours, 8);
  assert.equal(result.deductionHours, 1.5);
  assert.equal(result.netHours, 6.5);
  assert.deepEqual(result.deductions, [], 'participant maintenance detail is not an event snapshot');
});

test('zero-only machine deduction detail allows the guarded legacy report breakdown fallback', () => {
  const result = buildGiaCongMachineAccounting({
    operation_mode: 'MACHINE',
    machineLines: [{
      id: 701,
      machine_event_id: null,
      machine_time_hours: 8,
      deduction_time_hours: 0,
      deductions_json: JSON.stringify([
        { deduction_type_id: 12, deduction_code: 'EMPTY', deduction_name: 'Placeholder', hours: 0 }
      ])
    }],
    deduction_time: 1.25,
    // Explicit machine-level legacy snapshot; Worker deductions are not a machine fallback.
    machineDeductionTime: 1.25,
    machineDeductions: [
      { deduction_type_id: 13, deduction_code: 'CHO_HANG', deduction_name: 'Chờ hàng', hours: 1.25 }
    ]
  }, new Map());

  assert.equal(result.grossHours, 8);
  assert.equal(result.deductionHours, 1.25);
  assert.equal(result.netHours, 6.75);
  assert.equal(result.deductions.length, 1);
  assert.equal(result.deductions[0].deduction_code, 'CHO_HANG');
});

test('shared event explicit zero and unknown remain independent of participant deductions',()=>{
 const report={machineLines:[{machine_event_id:7,machine_time_hours:3,deduction_time_hours:1},{machine_event_id:7,machine_time_hours:4,deduction_time_hours:2}]};
 for(const physical of [null,0,1.5]){
  const result=buildGiaCongMachineAccounting(report,new Map([[7,{machine_time_hours:8,physical_deduction_hours:physical}]]));
  assert.equal(result.grossHours,8);assert.equal(result.deductionHours,physical);assert.equal(result.netHours,physical===null?null:8-physical);assert.deepEqual(result.deductions,[]);
 }
});

// T08-B.1.7: strict equality distinguishes unknown duration from explicit zero.
for (const [grossHours, deductionHours, expected] of [
  [4,1,3],
  [3,0.5,2.5],
  [4,0,4],
  [0,0,0],
  [null,1,null],
  [4,null,null],
  [null,null,null],
  [2,3,null]
]) {
  test(`GC physical net hours: ${grossHours} - ${deductionHours} => ${expected}`, () => {
    assert.strictEqual(calculateGiaCongMachineNetHours(grossHours, deductionHours), expected);
  });
}

test('GC physical deduction greater than physical time remains unknown even on a linked event',()=>{
 const r=buildGiaCongMachineAccounting({machineLines:[{machine_event_id:42,machine_time_hours:2}]},new Map([[42,{machine_time_hours:2,physical_deduction_hours:3}]]));
 assert.equal(r.grossHours,2);
 assert.equal(r.deductionHours,3);
 assert.equal(r.netHours,null);
});
test('GC physical deduction snapshot invalid number never turns into zero',()=>{
 const r=buildGiaCongMachineAccounting({machineLines:[{machine_event_id:42,machine_time_hours:2}]},new Map([[42,{machine_time_hours:2,physical_deduction_hours:'oops'}]]));
 assert.equal(r.deductionHours,null);
 assert.equal(r.netHours,null);
});

test('one shared physical event is counted once across separate worker reports in an aggregation',()=>{
 const events=new Map([[97,{machine_time_hours:20,physical_deduction_hours:2}]]);
 const context={seenEvents:new Set(),seenDeductionKeys:new Set()};
 const worker1=buildGiaCongMachineAccounting({machineLines:[{machine_event_id:97,machine_time_hours:3}]},events,context);
 const worker2=buildGiaCongMachineAccounting({machineLines:[{machine_event_id:97,machine_time_hours:5}]},events,context);
 assert.deepEqual([worker1.grossHours,worker1.deductionHours,worker1.netHours],[20,2,18]);
 assert.deepEqual([worker2.grossHours,worker2.deductionHours,worker2.netHours],[0,0,0]);
 assert.equal(worker1.deductionHours+worker2.deductionHours,2);
});

test('invalid deduction on one event cannot be masked by a second machine in the aggregate',()=>{
 const r=buildGiaCongMachineAccounting({machineLines:[{machine_event_id:1},{machine_event_id:2}]},new Map([[1,{machine_time_hours:2,physical_deduction_hours:3}],[2,{machine_time_hours:10,physical_deduction_hours:0}]]));
 assert.equal(r.grossHours,12);
 assert.equal(r.deductionHours,3);
 assert.equal(r.netHours,null);
});
test('legacy machine-line excessive deduction cannot be compensated by an unrelated line',()=>{
 const r=buildGiaCongMachineAccounting({machineLines:[{machine_time_hours:2,deduction_time_hours:3},{machine_time_hours:10,deduction_time_hours:0}]},new Map());
 assert.equal(r.grossHours,12);
 assert.equal(r.deductionHours,3);
 assert.equal(r.netHours,null);
});


test('GC monthly physical summary fails closed for approved MACHINE report without lines',()=>{
 const {buildGcMachineMonthlySummaries}=require('../services/gcMonthlyScoreSummary');
 const rows=[{id:901,process_code:'GC',status:'approved',operation_mode:'MACHINE',work_date:'2026-12-01',machineLines:[],total_time:4,actual_time:3},
 {id:902,process_code:'GC',status:'approved',operation_mode:'MACHINE',work_date:'2026-12-02',machineLines:[{id:1,machine_time_hours:8,deduction_time_hours:0,deductions_json:'[]'}]}];
 const [result]=buildGcMachineMonthlySummaries(rows,new Map());
 assert.equal(result.source,'MIXED');
 assert.equal(result.machine_hours,null);
 assert.equal(result.machine_deduction_hours,null);
 assert.equal(result.net_machine_hours,null);
});


test('GC legacy physical line with unknown duration poisons monthly physical total, not worker credit',()=>{
 const {buildGcMachineMonthlySummaries}=require('../services/gcMonthlyScoreSummary');
 const rows=[{id:3001,process_code:'GC',status:'approved',operation_mode:'MACHINE',work_date:'2026-12-01',machineLines:[{id:1,machine_time_hours:null,deduction_time_hours:0,deductions_json:'[]'}]},
 {id:3002,process_code:'GC',status:'approved',operation_mode:'MACHINE',work_date:'2026-12-02',machineLines:[{id:2,machine_time_hours:8,deduction_time_hours:0,deductions_json:'[]'}]}];
 const [summary]=buildGcMachineMonthlySummaries(rows,new Map());
 assert.equal(summary.machine_hours,null);
 assert.equal(summary.net_machine_hours,null);
});

test('GC physical legacy line rejects negative and nonnumeric durations without inventing zero',()=>{
 for(const hours of [null,'',-1,'bad']){
  const result=buildGiaCongMachineAccounting({operation_mode:'MACHINE',machineLines:[{id:1,machine_time_hours:hours,deduction_time_hours:0,deductions_json:'[]'}]},new Map());
  assert.equal(result.grossHours,null,String(hours));
  assert.equal(result.netHours,null,String(hours));
 }
});


test('GC physical legacy deductions reject explicit invalid numbers instead of erasing them',()=>{
 const {calculateMachineLineDeductionHours}=require('../services/giaCongMachineDeductionHours');
 for(const patch of [{deduction_time_hours:-1},{deduction_time_hours:'bad'},
   {adjustment_minutes:-60},{adjustment_minutes:'bad'}]){
  assert.equal(calculateMachineLineDeductionHours({line:patch,lineDeductions:[]}),null);
 }
 for(const hours of [-1,'bad']){
  assert.equal(calculateMachineLineDeductionHours({line:{},lineDeductions:[{hours}]}),null);
 }
 assert.equal(calculateMachineLineDeductionHours({line:{},lineDeductions:[]}),0);
 assert.equal(calculateMachineLineDeductionHours({line:{deduction_time_hours:1,adjustment_minutes:120},lineDeductions:[{hours:1.5}]}),2);
});

test('GC invalid legacy deduction invalidates net machine hours while retaining gross hours',()=>{
 const report={operation_mode:'MACHINE',machineLines:[{id:9001,machine_time_hours:8,deduction_time_hours:-1,deductions_json:'[]'}]};
 const result=buildGiaCongMachineAccounting(report,new Map());
 assert.equal(result.grossHours,8);
 assert.equal(result.deductionHours,null);
 assert.equal(result.netHours,null);
});


test('GC legacy single-machine deduction cannot erase invalid explicit report snapshot',()=>{
 for(const machineDeductionTime of [-1,'invalid']){
  const result=buildGiaCongMachineAccounting({operation_mode:'MACHINE',machineDeductionTime,
    machineLines:[{id:5001,machine_time_hours:8,deduction_time_hours:0,deductions_json:'[]'}]},new Map());
  assert.equal(result.grossHours,8);
  assert.equal(result.deductionHours,null);
  assert.equal(result.netHours,null);
 }
});


test('GC monthly physical accounting preserves summed detailed deductions',()=>{
 const {buildGcMachineMonthlySummaries}=require('../services/gcMonthlyScoreSummary');
 const rows=[{id:99001,process_code:'GC',status:'approved',operation_mode:'MACHINE',work_date:'2026-12-03',
  machineLines:[{id:101,machine_time_hours:8,deduction_time_hours:0.5,deductions_json:'[{"hours":0.75},{"hours":0.5}]'}]}];
 const [summary]=buildGcMachineMonthlySummaries(rows,new Map());
 assert.equal(summary.machine_hours,8);
 assert.equal(summary.machine_deduction_hours,1.25);
 assert.equal(summary.net_machine_hours,6.75);
});


test('GC legacy invalid explicit line deductions cannot be hidden by report fallback',()=>{
 const {buildGiaCongMachineAccounting}=require('../services/giaCongMachineAccounting');
 const report={operation_mode:'MACHINE',machineDeductions:[{hours:0.5}],machineLines:[{
  id:901,machine_time_hours:8,deduction_time_hours:0,deductions_json:'[{"hours":-1}]'
 }]};
 const result=buildGiaCongMachineAccounting(report,new Map());
 assert.equal(result.grossHours,8);
 assert.equal(result.deductionHours,null);
 assert.equal(result.netHours,null);
});
