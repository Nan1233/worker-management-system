const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { calculateEventPhysical, isSharedEventManaged, assertApprovedEventForTempLine } = require('../services/machineProductionEventService');
const { validateMachineWorkerCapacityLocked } = require('../services/factoryMachineRuleService');
const { buildGiaCongMachineAccounting } = require('../services/giaCongMachineAccounting');

const root = path.resolve(__dirname, '..');
const repo = path.resolve(root, '..');

// The imported export/accounting services initialize the mysql2 pool.
// Close it after all assertions, including failing tests, so the test worker exits.
test.after(async () => { await require('../config/db').closePool(); });

function callbackExecutor(handler) {
  return { query(sql, params, cb) { try { cb(null, handler(sql, params)); } catch (e) { cb(e); } } };
}

test('physical event output is independent from worker credits and treats KQD as normal NG', () => {
  const result = calculateEventPhysical({
    physicalOkQuantity: 990,
    defects: [
      { defect_code: 'BAVIA', quantity: 6 },
      { defect_code: 'KQD', quantity: 4 },
    ],
    machineTimeHours: 1,
    standardOutput: 1000,
  });
  assert.equal(result.physicalNgQuantity, 10);
  assert.equal(result.physicalTotalOutput, 1000);
  assert.equal(result.physicalCountedOutput, 1000);
  assert.equal(result.maximumOutput, 1000);
  // Worker credits are intentionally not an input to physical calculation.
  assert.equal(Object.prototype.hasOwnProperty.call(result, 'workerCredit'), false);
});

test('unconfigured KQD_TEST remains a normal physical defect', () => {
  const result = calculateEventPhysical({
    physicalOkQuantity: 990,
    defects: [{ defect_code: 'KQD_TEST', quantity: 10 }],
    machineTimeHours: 1,
    standardOutput: 1000,
  });
  assert.equal(result.physicalNgQuantity, 10);
  assert.equal(result.physicalCountedOutput, 1000);
});

test('GC shared-event accounting follows explicit capacity config, independently of automation', () => {
  assert.equal(isSharedEventManaged('GC', '5', { max_workers_per_machine: 2, is_automatic: 0 }), true);
  assert.equal(isSharedEventManaged('GC', 'C5', { max_workers_per_machine: 1, is_automatic: 1 }), false);
  assert.equal(isSharedEventManaged('MAI', '5', { max_workers_per_machine: 2 }), false);
});

test('approval hard-block accepts only matching approved event', async () => {
  const good = callbackExecutor((sql) => {
    if (/SELECT process_code FROM processes/.test(sql)) return [{ process_code: 'GC' }];
    if (/FROM machines WHERE/.test(sql)) return [{ machine_code: '5', max_workers_per_machine: 2 }];
    if (/FROM machine_production_events/.test(sql)) return [{ id: 123, process_id: 1, machine_id: 5, machine_code: '5', product_code: 'PX', work_date: '2026-08-12', shift: 'A', status: 'approved' }];
    return [];
  });
  await assert.doesNotReject(() => assertApprovedEventForTempLine(good, {
    report: { process_id: 1, work_date: '2026-08-12', shift: 'A' },
    line: { machine_event_id: 123, machine_id: 5, machine_code: '5', product_code: 'PX' },
  }));

  const noEvent = callbackExecutor((sql) => /SELECT process_code FROM processes/.test(sql) ? [{ process_code: 'GC' }] : (/FROM machines WHERE/.test(sql) ? [{ machine_code: '5', max_workers_per_machine: 2 }] : []));
  await assert.rejects(() => assertApprovedEventForTempLine(noEvent, {
    report: { process_id: 1, work_date: '2026-08-12', shift: 'A' },
    line: { machine_event_id: null, machine_id: 5, machine_code: '5', product_code: 'PX' },
  }), (error) => error.code === 'MACHINE_EVENT_REQUIRED');
});

test('GC transactional capacity rejects excess combined duration on a single-capacity machine', async () => {
  const executor = callbackExecutor(sql => {
    if (/FROM machines WHERE/.test(sql)) return [{ machine_code: '5', max_workers_per_machine: 1 }];
    if (/FROM production_temp_machine_lines/.test(sql)) return [{ worker_id: 7, machine_code: '5', machine_time_hours:11, deduction_time_hours:0 }];
    return [];
  });
  const result = await validateMachineWorkerCapacityLocked({
    executor, processCode:'GC', processId:1,
    machineLines:[{ machine_id:5, machine_code:'5', machine_time_hours:2, deduction_time_hours:0 }],
    workerId:42, workDate:'2026-08-12', shift:'A'
  });
  assert.equal(result.valid,false);
  assert.match(result.errors.machine_lines,/vượt tổng thời lượng tham gia cho phép trên máy 5/);
});

test('GC transactional capacity allows same worker and scopes conflicts to date/shift', async () => {
  const calls = [];
  const executor = callbackExecutor((sql, params) => { calls.push({sql,params}); return /FROM machines WHERE/.test(sql) ? [{machine_code:'5',max_workers_per_machine:2}] : /FROM production_temp_machine_lines/.test(sql) && params[2]==='A' ? [{worker_id:7,machine_id:5,machine_code:'5',machine_time_hours:2,deduction_time_hours:0}] : []; });
  const sameWorker = await validateMachineWorkerCapacityLocked({
    executor, processCode:'GC', processId:1,
    machineLines:[{ machine_id:5, machine_code:'5', machine_time_hours:2, deduction_time_hours:0 }],
    workerId:7, workDate:'2026-08-12', shift:'A'
  });
  const nextShift = await validateMachineWorkerCapacityLocked({
    executor, processCode:'GC', processId:1,
    machineLines:[{ machine_id:5, machine_code:'5', machine_time_hours:2, deduction_time_hours:0 }],
    workerId:42, workDate:'2026-08-12', shift:'B'
  });
  assert.equal(sameWorker.valid,true);
  assert.equal(nextShift.valid,true);
  assert.equal(calls.length,6);
  for (const [offset,shift] of [[0,'A'],[3,'B']]) {
    const [config,pending,approved] = calls.slice(offset,offset+3);
    assert.match(config.sql,/FROM machines WHERE[\s\S]*ORDER BY id FOR UPDATE/);
    assert.match(pending.sql,/FROM production_temp_machine_lines[\s\S]*JOIN production_reports_temp[\s\S]*FOR UPDATE/);
    assert.match(approved.sql,/FROM production_report_machine_lines[\s\S]*JOIN production_reports r[\s\S]*FOR UPDATE/);
    assert.deepEqual(pending.params,[1,'2026-08-12',shift,shift==='A'?7:42,5,'5']);
    assert.deepEqual(approved.params,pending.params);
  }
  assert.match(calls[1].sql,/production_reports_temp/);
  assert.match(calls[1].sql,/r\.worker_id=\?/);
  const occupiedCalls = calls.filter(call => /production_reports_temp/.test(call.sql));
  assert.deepEqual(occupiedCalls[0].params.slice(0,3),[1,'2026-08-12','A']);
  assert.deepEqual(occupiedCalls[1].params.slice(0,3),[1,'2026-08-12','B']);
});

test('GC capacity is not applied to other processes', async () => {
  const executor = callbackExecutor(() => [{ worker_id: 7, machine_code: '5' }]);
  const result = await validateMachineWorkerCapacityLocked({
    executor, processCode:'MAI', processId:2,
    machineLines:[{ machine_id:5, machine_code:'5', machine_time_hours:2, deduction_time_hours:0 }],
    workerId:42, workDate:'2026-08-12', shift:'A'
  });
  assert.equal(result.valid,true);
});

test('GC still allows one worker to operate up to four distinct machines', async () => {
  const executor = callbackExecutor(sql => /FROM machines WHERE/.test(sql) ? ['5','6','7','11'].map(machine_code=>({machine_code,max_workers_per_machine:1})) : []);
  const four = await validateMachineWorkerCapacityLocked({
    executor, processCode:'GC', processId:1,
    machineLines:['5','6','7','11'].map((machine_code,index)=>({machine_id:index+1,machine_code,participation_start_at:'2026-08-12 08:00:00',participation_end_at:'2026-08-12 10:00:00'})),
    workerId:42, workDate:'2026-08-12', shift:'A'
  });
  const five = await validateMachineWorkerCapacityLocked({
    executor, processCode:'GC', processId:1,
    machineLines:['1','2','3','4','5'].map((machine_code,index)=>({machine_id:index+1,machine_code,participation_start_at:'2026-08-12 08:00:00',participation_end_at:'2026-08-12 10:00:00'})),
    workerId:42, workDate:'2026-08-12', shift:'A'
  });
  assert.equal(four.valid,true);
  assert.equal(five.valid,false);
  assert.match(five.errors.machine_lines,/tối đa 4 máy/);
});

test('worker report approval copies machine_event_id and cannot fabricate physical event', () => {
  const createModel = fs.readFileSync(path.join(root, 'models/productionTempCreateModel.js'), 'utf8');
  const approval = fs.readFileSync(path.join(root, 'models/productionTempApprovalModel.js'), 'utf8');
  assert.match(createModel, /report_id, machine_event_id, machine_id/);
  assert.match(createModel, /line\.machine_event_id \|\| null/);
  assert.match(approval, /createApprovalSnapshotValidator\(\{ getTempMachineLines \}\)/);
  const snapshotService = fs.readFileSync(path.join(root, 'services/productionTempApprovalSnapshotService.js'), 'utf8');
  assert.match(snapshotService, /assertApprovedEventForTempLine/);
  assert.doesNotMatch(createModel, /physical_counted_output\s*\/\s*(?:worker|4)/i);
});

test('dashboard machine metrics aggregate approved physical events, not worker credits', () => {
  const source = fs.readFileSync(path.join(root, 'controllers/dashboardController.js'), 'utf8');
  assert.match(source, /FROM machine_production_events e/);
  assert.match(source, /SUM\(e\.physical_counted_output\)/);
  assert.doesNotMatch(source.match(/SELECT COUNT\(DISTINCT e\.machine_id\)[\s\S]*?\),\n\s*db\.promise/)?.[0] || '', /SUM\(ml\.counted_output\)/);
});

test('Excel company payload carries physical events separately from worker reports', () => {
  const backend = fs.readFileSync(path.join(root, 'controllers/companyExcelDataController.js'), 'utf8');
  const loader = fs.readFileSync(path.join(root, 'services/bulkCompanyExcelDataService.js'), 'utf8');
  const desktop = fs.readFileSync(path.join(repo, 'desktop/electron/monthlyWorkbookLocal.cjs'), 'utf8');
  assert.match(loader, /physicalMachineEvents/);
  assert.match(loader, /FROM machine_production_events e/);
  assert.match(backend, /processes: processData/);
  const physicalMetadata = fs.readFileSync(path.join(repo, 'desktop/electron/monthlyWorkbookPhysicalEvents.cjs'), 'utf8');
  assert.match(desktop, /createPhysicalMachineMetadata/);
  assert.match(physicalMetadata, /_KTC_MACHINE_EVENTS/);
  assert.match(physicalMetadata, /physical_counted_output/);
});

test('shared-machine scanner is read-only and never creates events automatically', () => {
  const scanner = fs.readFileSync(path.join(root, 'services/sharedMachineAccountingAuditService.js'), 'utf8');
  const cli = fs.readFileSync(path.join(root, 'scripts/auditSharedMachineAccounting.js'), 'utf8');
  for (const source of [scanner, cli]) {
    assert.doesNotMatch(source, /\b(?:UPDATE|DELETE|INSERT|ALTER)\b/i);
  }
  assert.match(scanner, /SHARED_MACHINE_EVENT_UNKNOWN/);
  assert.match(scanner, /SHARED_MACHINE_DUPLICATE_OUTPUT_RISK/);
  assert.match(scanner, /SHARED_MACHINE_CAPACITY_DOUBLE_COUNT/);
  assert.match(scanner, /SHARED_MACHINE_OVERLAP_AMBIGUOUS/);
  assert.match(scanner, /SHARED_MACHINE_ALLOCATION_UNKNOWN/);
});

test('split GC reports re-check the 12-hour cap under the worker lock only once per group', () => {
  const source = fs.readFileSync(path.join(root, 'services/productionTempSubmissionService.js'), 'utf8');
  assert.match(source, /data\._daily_hours_machine_lines = machineLines/);
  assert.match(source, /childData\._skip_daily_hours_enforcement = index > 0/);
  const guardSource = fs.readFileSync(path.join(root, 'models/productionTempDailyHoursPolicy.js'), 'utf8');
  assert.match(guardSource, /SELECT id FROM workers WHERE id=\? FOR UPDATE/);
  assert.match(fs.readFileSync(path.join(root, 'models/productionTempCreateModel.js'), 'utf8'), /enforceDailyHoursLocked\(executor, data\)/);
});

test('GC process code is resolved from the database when the client sends only process_id', () => {
  const source = fs.readFileSync(path.join(root, 'services/productionTempSubmissionService.js'), 'utf8');
  const groupingSource = fs.readFileSync(path.join(root, 'services/productionMachineReportGrouping.js'), 'utf8');
  const dailyPolicy = fs.readFileSync(path.join(root, 'models/productionTempDailyHoursPolicy.js'), 'utf8');
  assert.match(dailyPolicy, /const resolvedProcessCode = String\(processRows\?\.\[0\]\?\.process_code/);
  assert.match(dailyPolicy, /if \(resolvedProcessCode\) \{\s*data\.process_code = resolvedProcessCode;/);
  assert.match(source, /const reportMachineLines = String\(data\.process_code \|\| ""\)[\s\S]*=== "MAI"[\s\S]*\? machineLines[\s\S]*groupMaiMachineProductLines\(machineLines\)/);
  assert.match(source, /const authoritativeProcess = trusted\?\.processId === Number\(data\.process_id\) && trusted\.code[\s\S]*?: await query\(db/);
  assert.match(source, /data\.process_code = authoritativeCode;/);
  assert.match(source, /data\._resolved_process_code = authoritativeCode;/);
  assert.match(source, /const splitMachines = shouldSplitMachineReports\(data, reportMachineLines\)/);
  assert.match(groupingSource, /const isMaiProcess = \(data\) => \["MAI", "DO", "CAN", "EP"\]\.includes\(processCodeOf\(data\)\)/);
  assert.match(groupingSource, /machine_group_request_id/);
  assert.match(groupingSource, /line\.product_code/);
  assert.match(groupingSource, /:line:/);
});

test('repository introduces no equal-split allocation in F05 production files', () => {
  const files = [
    'services/machineProductionEventService.js',
    'services/factoryMachineRuleService.js',
    'models/productionTempCreateModel.js',
    'models/productionTempUpdateModel.js',
  ];
  for (const rel of files) {
    const source = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.doesNotMatch(source, /physical(?:Output|_output|_counted_output)\s*\/\s*(?:worker|workers|workerCount|4|N)/i);
    assert.doesNotMatch(source, /equalShare|splitEqually/i);
  }
});

test('company Excel passes GC machine mode into canonical accounting for legacy deduction fallback', () => {
  const loader = fs.readFileSync(path.join(root, 'services/bulkCompanyExcelDataService.js'), 'utf8');
  assert.match(loader, /buildGiaCongMachineAccounting\([\s\S]*?operation_mode:\s*report\.operation_mode/);
});

test('bulk company Excel uses approved detail exclusively, including empty collections', () => {
  const loader = fs.readFileSync(path.join(root, 'services/bulkCompanyExcelDataService.js'), 'utf8');
  assert.match(loader, /const deductions = persistedDeductions;/);
  assert.match(loader, /const reportDefects = persistedDefects;/);
  assert.doesNotMatch(loader, /FROM production_temp_(?:deductions|defects)/);
  assert.doesNotMatch(loader, /reports\.find\(\(item\) => Number\(item\.source_temp_id\)/);
});

test('approved detail integrity detects missing legacy rows without recovering obsolete temp details', () => {
  const { approvedDetailIntegrity } = require('../services/bulkCompanyExcelDataService')._test;
  const current = { operation_mode: 'MANUAL', deduction_time: 0.25, tt_ng: 2 };
  assert.deepEqual(approvedDetailIntegrity(current, [{hours:0.25}], [{quantity:2}]), {source:'APPROVED',complete:true,issues:[]});
  assert.deepEqual(approvedDetailIntegrity(current, [], []).issues, ['DEDUCTION_TOTAL_MISMATCH','NG_TOTAL_MISMATCH']);
  assert.deepEqual(approvedDetailIntegrity({...current,deduction_time:0,tt_ng:0}, [], []), {source:'APPROVED',complete:true,issues:[]});
  assert.deepEqual(approvedDetailIntegrity(current, [{hours:0.5}], [{quantity:9}]).issues, ['DEDUCTION_TOTAL_MISMATCH','NG_TOTAL_MISMATCH']);
});

test('bulk company Excel preserves worker deductions separately from physical machine deductions', () => {
  const loader = fs.readFileSync(path.join(root, 'services/bulkCompanyExcelDataService.js'), 'utf8');
  assert.match(loader, /const deductions = persistedDeductions/);
  assert.match(loader, /machineDeductions: machineAccounting\?\.deductions \|\| \[\]/);
  assert.doesNotMatch(loader, /deductions = machineDeductions/);
  assert.doesNotMatch(loader, /machineLines,\s*deductions,\s*total_time/);
  const workerDeductions = [{hours:0.25}];
  const physical = buildGiaCongMachineAccounting({operation_mode:'MACHINE',machineLines:[{id:1,machine_event_id:501,machine_time_hours:2,deductions_json:JSON.stringify([{deduction_type_id:7,deduction_code:'STOP',hours:0.5}])}]},new Map([[501,{id:501,machine_time_hours:6,physical_deduction_hours:0.5}]]));
  assert.equal(physical.deductionHours,0.5);
  assert.deepEqual(workerDeductions,[{hours:0.25}]);
});

test('shared physical event is counted once when several Worker lines reference it', () => {
  const report = {
    operation_mode: 'MACHINE',
    machineLines: [
      { id: 1, machine_event_id: 501, machine_time_hours: 2, deductions_json: JSON.stringify([{ deduction_type_id: 7, deduction_code: 'STOP', hours: 0.5 }]) },
      { id: 2, machine_event_id: 501, machine_time_hours: 3, deductions_json: JSON.stringify([{ deduction_type_id: 7, deduction_code: 'STOP', hours: 0.5 }]) }
    ]
  };
  const result = buildGiaCongMachineAccounting(report, new Map([[501, { id: 501, machine_time_hours: 6, physical_deduction_hours: 0.5 }]]));
  assert.equal(result.source, 'MACHINE_EVENT');
  assert.equal(result.grossHours, 6, 'physical hours are counted once per event');
  assert.equal(result.deductionHours, 0.5, 'physical downtime is counted once per event');
  assert.equal(result.netHours, 5.5);
  assert.deepEqual(result.deductions, [], 'worker line details are not physical event details');
});

test('different physical events are summed independently without merging Worker participation', () => {
  const report = {
    operation_mode: 'MACHINE',
    machineLines: [
      { id: 11, machine_event_id: 601, machine_time_hours: 2, deductions_json: JSON.stringify([{ deduction_type_id: 7, deduction_code: 'STOP', hours: 0.25 }]) },
      { id: 12, machine_event_id: 602, machine_time_hours: 3, deductions_json: JSON.stringify([{ deduction_type_id: 8, deduction_code: 'CHANGE', hours: 0.75 }]) }
    ]
  };
  const result = buildGiaCongMachineAccounting(report, new Map([
    [601, { id: 601, machine_time_hours: 4, physical_deduction_hours: 0.25 }],
    [602, { id: 602, machine_time_hours: 5, physical_deduction_hours: 0.75 }]
  ]));
  assert.equal(result.source, 'MACHINE_EVENT');
  assert.equal(result.grossHours, 9);
  assert.equal(result.deductionHours, 1);
  assert.equal(result.netHours, 8);
  assert.deepEqual(result.deductions, [], 'linked worker details cannot populate physical deductions');
});

test('missing one linked physical event reports partial source and never invents its hours', () => {
  const report = {
    operation_mode: 'MACHINE',
    machineLines: [
      { id: 21, machine_event_id: 701, machine_time_hours: 2, excel_machine_time_hours: 8 },
      { id: 22, machine_event_id: 702, machine_time_hours: 3, excel_machine_time_hours: 9 }
    ]
  };
  const result = buildGiaCongMachineAccounting(report, new Map([
    [701, { id: 701, machine_time_hours: 4, physical_deduction_hours: 0 }]
  ]));
  assert.equal(result.source, 'MACHINE_EVENT_PARTIAL');
  assert.equal(result.grossHours, null, 'incomplete physical total is unknown, not partial labor hours');
  assert.equal(result.deductionHours, null);
  assert.equal(result.netHours, null);
});

test('unlinked legacy machine lines use line-level physical-hour fallback only', () => {
  const report = {
    operation_mode: 'MACHINE',
    machineLines: [
      { id: 31, machine_event_id: null, machine_time_hours: 2, excel_machine_time_hours: 4 },
      { id: 32, machine_event_id: null, machine_time_hours: 3, excel_machine_time_hours: 5 }
    ]
  };
  const result = buildGiaCongMachineAccounting(report, new Map());
  assert.equal(result.source, 'MACHINE_LINE');
  assert.equal(result.grossHours, 9, 'legacy line fallback uses excel_machine_time_hours where present');
  assert.equal(result.netHours, 9);
});

test('machine report with no machine lines is explicitly marked as missing', () => {
  const result = buildGiaCongMachineAccounting({ operation_mode: 'MACHINE', machineLines: [] }, new Map());
  assert.equal(result.source, 'MACHINE_DATA_MISSING');
  assert.equal(result.grossHours, 0);
  assert.equal(result.netHours, 0);
});


test('Mài preserves repeated machine/product runs as separate reports', () => {
  const source = fs.readFileSync(path.join(root, 'services/productionTempSubmissionService.js'), 'utf8');
  const groupingSource = fs.readFileSync(path.join(root, 'services/productionMachineReportGrouping.js'), 'utf8');
  assert.match(groupingSource, /const shouldSplitMachineReports = \(data, machineLines\) =>[\s\S]*isGiaCongProcess\(data\) \|\| isMaiProcess\(data\)/);
  assert.match(source, /const reportMachineLines = String\(data\.process_code \|\| ""\)[\s\S]*=== "MAI"[\s\S]*\? machineLines[\s\S]*groupMaiMachineProductLines\(machineLines\)/);
  assert.doesNotMatch(source, /DO_SINGLE_MACHINE_REQUIRED/);
  assert.match(groupingSource, /line\.product_code/);
  assert.match(groupingSource, /:line:/);
  assert.match(groupingSource, /machine_group_request_id/);
  assert.match(source, /const splitMachines = shouldSplitMachineReports\(data, reportMachineLines\)/);
  assert.doesNotMatch(source, /splitGcLinePayload/);
});

test('parallel-machine daily hours aggregate net hours by machine before taking the maximum', () => {
  const source = fs.readFileSync(path.join(root, 'services/productionTempSubmissionService.js'), 'utf8');
  const createModel = fs.readFileSync(path.join(root, 'models/productionTempCreateModel.js'), 'utf8');
  const updateModel = fs.readFileSync(path.join(root, 'models/productionTempUpdateModel.js'), 'utf8');
  const policy = fs.readFileSync(path.join(root, 'models/productionTempDailyHoursPolicy.js'), 'utf8');
  assert.match(policy, /incomingDailyWorkHours\(/);
  assert.match(source, /enforceDailyWorkerHours\(/);
  assert.match(createModel, /enforceDailyHoursLocked\(/);
  assert.match(updateModel, /checkDailyHours\(/);
  const { incomingDailyWorkHours } = require('../services/productionDailyHoursCalculation');
  const lines = [
    {machine_code:'5',machine_time_hours:3,deduction_time_hours:1},
    {machine_code:'5',machine_time_hours:4,deduction_time_hours:0.5},
    {machine_code:'6',machine_time_hours:5,deduction_time_hours:0.5}
  ];
  for(const process of ['GC','MAI']) assert.equal(incomingDailyWorkHours({actual_time:0},lines,process),5.5);
});

test('MAI child identity uses run position to distinguish identical machine and product', () => {
  const source = fs.readFileSync(path.join(root, 'services/productionMachineReportGrouping.js'), 'utf8');
  const submission = fs.readFileSync(path.join(root, 'services/productionTempSubmissionService.js'), 'utf8');
  assert.match(source, /processCodeOf\(data\) === "MAI"/);
  assert.match(source, /mai-run:/);
  assert.match(source, /\$\{index\}/);
  assert.match(submission, /\? machineLines[\s\S]*groupMaiMachineProductLines\(machineLines\)/);
  assert.match(submission, /machineLineGroups\.push\(\{ tempReportId: tempId, processId: data\.process_id, machineLines: \[reportMachineLines\[index\]\] \}\)/);
});

test('dashboard worker-hour metrics use GC MACHINE worker participation lines, not parent report actual_time', () => {
  const source = fs.readFileSync(path.join(root, 'controllers/dashboardController.js'), 'utf8');
  assert.ok(source.includes("UPPER(p.process_code)='GC' AND UPPER(COALESCE(r.operation_mode,''))='MACHINE' THEN COALESCE(x.worker_hours,0)"));
  assert.ok(source.includes('AS actual_worker_hours,COALESCE(SUM(x.earned_standard_hours),0) AS earned_standard_hours FROM production_reports r JOIN processes p ON p.id=r.process_id LEFT JOIN'));
  assert.ok(source.includes('AS worker_hours FROM production_reports r JOIN processes p ON p.id=r.process_id JOIN workers'));
  assert.ok(source.includes('SUM(CASE WHEN COALESCE(machine_time_hours,0)>0 THEN machine_time_hours ELSE 0 END) AS worker_hours'));
  assert.ok(source.includes("COALESCE(ml.worker_hours,0) ELSE COALESCE(r.actual_time,0) END"));
});
