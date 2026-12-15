'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { buildProcessWorkbookLocal, _private } = require('../electron/monthlyWorkbookLocal.cjs');

const physicalEvent = {
  id: 9026,
  process_id: 1,
  machine_id: 50,
  machine_code: 'C2556-2',
  product_code: 'QC5-1657',
  work_date: '2026-10-30',
  shift: 'A',
  status: 'approved',
  machine_time_hours: 8,
  physical_deduction_hours: 0.5,
  physical_ok_quantity: 140,
  physical_ng_quantity: 5,
  physical_counted_output: 145,
  physical_total_output: 145,
  standard_output: 100,
  maximum_output: 800
};

function workerReport(id, code, hours, ok) {
  return {
    id,
    dataSource: 'production_reports',
    isApprovedDatabaseRecord: true,
    status: 'approved',
    process_code: 'GC',
    work_date: '2026-10-30',
    entry_date: '2026-10-30',
    created_at: '2026-10-30 08:00:00',
    updated_at: '2026-10-30 09:00:00',
    worker_code: code,
    full_name: 'Worker test ' + code,
    shift: 'A',
    operation_type: 'CUT',
    operation_mode: 'MACHINE',
    machine_no: 'C2556-2',
    product_name: 'QC5-1657',
    total_time: 0,
    actual_time: 0,
    deduction_time: 0,
    actual_output: 0,
    tt_ok: 0,
    tt_ng: 0,
    training_percent_snapshot: 100,
    standard_output: 0,
    deductions: [],
    defects: [],
    machineLines: [{
      id: id * 10,
      machine_event_id: physicalEvent.id,
      machine_id: physicalEvent.machine_id,
      machine_code: physicalEvent.machine_code,
      product_code: physicalEvent.product_code,
      machine_time_hours: hours,
      excel_machine_time_hours: physicalEvent.machine_time_hours,
      deduction_time_hours: 0.5,
      standard_output: 100,
      ok_quantity: ok,
      ng_quantity: 0,
      deductions_json: JSON.stringify([{
        deduction_type_id: 7,
        deduction_code: 'STOP',
        deduction_name: 'Dừng máy',
        hours: 0.5
      }]),
      defects: []
    }],
    eventLines: [physicalEvent]
  };
}

const reports = [
  workerReport(1101, 'W001', 3, 60),
  { ...workerReport(1102, 'W002', 4, 80), training_percent_snapshot: 50, training_percent: 100 }
];

const payload = {
  dataSource: 'tidb.production_reports.approved',
  yearMonth: '2026-10',
  processes: {
    GC: {
      processId: 1,
      processCode: 'GC',
      processName: 'Gia công',
      reports,
      physicalMachineEvents: [physicalEvent, { ...physicalEvent }],
      deductionTypes: [{
        id: 7, code: 'STOP', deduction_code: 'STOP',
        deduction_name: 'Dừng máy', name: 'Dừng máy'
      }],
      defectTypes: []
    }
  }
};

test('actual GC Desktop XLSX round trip preserves worker participation and one shared physical event', async () => {
  const built = await buildProcessWorkbookLocal({
    date: '2026-10-30', payload, processCode: 'GC'
  });
  assert.equal(built.fileName, '04_CAT_LONG_10-2026.xlsx');
  assert.ok(Buffer.isBuffer(built.buffer));
  assert.ok(built.buffer.byteLength > 1000);

  // Parse the real ZIP/XLSX bytes, not a mocked worksheet or source-regex.
  const opened = new ExcelJS.Workbook();
  await opened.xlsx.load(built.buffer);

  const visible = opened.worksheets
    .filter((sheet) => sheet.state !== 'veryHidden' && sheet.state !== 'hidden')
    .map((sheet) => sheet.name);
  // The approved Workbook1 template names its visible GC sheet 'Gia công'.
  // Preserve that template name instead of renaming the exported worksheet.
  assert.deepEqual(visible, ['Gia công', 'TAY MÁY CẮT LỒNG']);
  const sheet = opened.getWorksheet('Gia công');
  assert.equal(sheet.views[0].xSplit, 4);
  assert.equal(sheet.views[0].ySplit, 3, 'freeze only the Workbook1 GC header, not report rows');

  // Use the actual Workbook1 metadata mapping, not legacy header names.
  const config = JSON.parse(String(opened.getWorksheet('_KTC_SYNC').getCell('A1').value));
  const mapping = new Map(config.columns.map(field => [field.key, field.index]));
  const header = new Map(Object.entries({'Mã NV':'workerCode','Tổng thời gian':'workingTime','Thời gian thực tế':'actualTime','Tổng thời gian trừ':'deductionTime','OK':'ok','Tổng NG':'ng','ID':'id'}).map(([label,key])=>[label,mapping.get(key)]));
  for (const [label,index] of header) assert.ok(Number.isInteger(index) && index>0, 'missing XLSX mapping '+label);
  assert.equal(sheet.getColumn(header.get('ID')).hidden,true);

  const workerRows = new Map();
  for (let row = 5; row <= sheet.rowCount; row += 1) {
    const code = String(sheet.getCell(row, header.get('Mã NV')).value || '');
    if (code === 'W001' || code === 'W002') workerRows.set(code, row);
  }
  assert.equal(workerRows.size, 2, 'two separate worker credit rows must remain');

  for (const report of reports) {
    const row = workerRows.get(report.worker_code);
    const snapshot = _private.reportSnapshot(report);
    assert.equal(sheet.getCell(row, header.get('ID')).value, report.id);
    assert.equal(sheet.getCell(row, header.get('Tổng thời gian')).value, snapshot.workingTime);
    // Workbook1 mirrors participation hours in the hidden secondary time column.
    assert.equal(sheet.getCell(row, header.get('Thời gian thực tế')).value, snapshot.workingTime);
    assert.equal(sheet.getColumn(header.get('Thời gian thực tế')).hidden, true);
    assert.equal(sheet.getCell(row, header.get('Tổng thời gian trừ')).value, snapshot.deductionTime);
    assert.equal(sheet.getCell(row, header.get('OK')).value, report.worker_code === 'W001' ? 60 : 80);
    assert.equal(snapshot.standard, report.worker_code === 'W001' ? 100 : 50, 'training snapshot weights worker standard, not physical standard');
    assert.equal(sheet.getCell(row, header.get('Tổng NG')).value, snapshot.ng);
    assert.notEqual(snapshot.workingTime, 8, 'worker participation must not inherit shared machine hours');
  }
  assert.equal(
    reports.reduce((sum, report) => sum + _private.reportSnapshot(report).workingTime, 0), 7
  );

  const helper = opened.getWorksheet('TAY MÁY CẮT LỒNG');
  assert.ok(helper);
  assert.match(helper.getCell('C4').value.formula, /'Gia công'!C5\b/,
    'first helper row references first Workbook1 report');
  assert.match(helper.getCell('C5').value.formula, /'Gia công'!C6\b/,
    'second helper row references second Workbook1 report');

  const metadata = opened.getWorksheet('_KTC_MACHINE_EVENTS');
  assert.ok(metadata);
  assert.equal(metadata.state, 'veryHidden');
  assert.equal(metadata.rowCount, 2, 'same physical event must be exported only once');
  assert.equal(metadata.getCell('A2').value, physicalEvent.id);
  assert.equal(metadata.getCell('K2').value, 8);
  assert.equal(metadata.getCell('G2').value, 140);
  assert.equal(metadata.getCell('I2').value, 145, 'physical counted output recorded exactly once');
  assert.equal(reports.reduce((sum, report) => sum + _private.reportSnapshot(report).deductionTime, 0), 1, 'worker deductions remain independent of one physical deduction');
  assert.equal(metadata.getCell('O2').value, 0.5, 'shared machine deduction recorded once');
  assert.equal(metadata.getCell('Q2').value, 'TOTAL_ONLY_NO_BREAKDOWN');
  assert.equal(metadata.getCell('P2').value, null, 'worker deduction details are not physical breakdown');
  assert.equal(
    [...Array(metadata.rowCount - 1)].reduce(
      (sum, _, index) => sum + Number(metadata.getCell(index + 2, 11).value || 0), 0
    ), 8, 'physical machine hours are not doubled by two workers'
  );

  const sync = opened.getWorksheet('_KTC_SYNC');
  assert.ok(sync);
  assert.equal(sync.state, 'veryHidden');
  const syncMeta = JSON.parse(String(sync.getCell('A1').value));
  assert.equal(syncMeta.processCode, 'GC');
  assert.equal(syncMeta.yearMonth, '2026-10');
  const syncIds = [];
  for (let r = 3; r <= sync.rowCount; r += 1) syncIds.push(Number(sync.getCell(r, 1).value));
  assert.deepEqual(syncIds.sort((a, b) => a - b), [1101, 1102]);
});


test('GC PRODUCT oracle matches Desktop metrics and serialized company XLSX formula cache', async () => {
  const { _private: company } = require('../electron/companyExcelLocal.cjs');
  const { calculateProductionMetrics } = require('../electron/productionCalculationEngine.cjs');
  const { calculateMaiDoMonthlyScore } = require('../../shared/productionMetricPrimitives.cjs');
  const report = {
    id: 1201, process_code: 'GC', operation_mode: 'PRODUCT', status: 'approved',
    worker_code: 'SYNTH-ORACLE', full_name: 'Synthetic oracle', shift: 'A',
    work_date: '2026-10-30', product_name: 'SYNTH-X',
    total_time: 5, actual_time: 4, deduction_time: 1, standard_output: 100,
    training_percent_snapshot: 50, training_percent: 100,
    actual_output: 200, tt_ok: 185, tt_ng: 15,
    deductions: [{ deduction_code: 'NGHI_GIAI_LAO', hours: 1 }],
    defects: [{ defect_code: 'KQD', quantity: 5 }, { defect_code: 'BAVIA', quantity: 10 }]
  };
  const m = company.getMetrics(report);
  assert.deepEqual([m.totalTime,m.deductionTotal,m.actualTime,m.standardOutput,m.trainingPercent,m.plannedOutput,m.actualOutput,m.ok,m.totalNg,m.achievement],
    [5,1,4,100,50,200,200,185,15,1]);
  const desktop = calculateProductionMetrics(report);
  assert.deepEqual([desktop.workingTime,desktop.deductionTime,desktop.actualTime,desktop.standard,desktop.trainingPercent,desktop.plannedOutput,desktop.adjustedOutput,desktop.ok,desktop.allNg,desktop.achievement],
    [5,1,4,100,50,200,200,185,15,1]);
  const monthly = calculateMaiDoMonthlyScore([{ output:desktop.adjustedOutput,plannedOutput:desktop.plannedOutput }]);
  assert.equal(monthly.score,25);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Cắt lồng');
  company.writeRow(sheet,327,report,company.LAYOUTS.GIA_CONG,[],[],1);
  const opened = new ExcelJS.Workbook();
  await opened.xlsx.load(await workbook.xlsx.writeBuffer());
  const row = opened.getWorksheet('Cắt lồng');
  const value = address => { const v=row.getCell(address).value; return v && typeof v==='object' && 'formula' in v ? v.result : v; };
  assert.deepEqual(['G327','J327','H327','F327','AB327','AC327','AG327','AH327','AD327'].map(value),
    [5,1,4,0.5,200,200,185,15,1]);
  assert.equal(row.getCell('AD327').value.formula,'IFERROR(AC327/AB327,0)');
});
