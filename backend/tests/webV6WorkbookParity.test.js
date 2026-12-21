'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const ExcelJS = require('exceljs');
const fs = require('node:fs');
const root = path.resolve(__dirname, '../..');
process.env.NODE_PATH = [path.join(root, 'backend/node_modules'), process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
Module._initPaths();
const { buildWorkerSplit } = require('../../desktop/electron/excelExportContractPatch.v6.cjs');
const { createWebV6TemplateProvider } = require('../services/webV6TemplateProvider');
const adapterPath = require.resolve('../services/webV6ExcelExportAdapter');
const actor = { id: 42, role: 'manager' };
const defectCodes = { GC: 'CAT01', MAI: 'MAI_NG_01', DO: 'DO_NG_01', CAN: 'CAN01', EP: 'EP01', XLBV: 'XLBV01', K1: null, K2: null, SX3: null, CVK: null };
function payload(code) {
  return { yearMonth: '2026-11', dataSource: 'tidb.production_reports.approved',
    partialProcessData: true, selectedProcessCodes: [code],
    processes: { [code]: { reports: [{
      id: 101, work_date: '2026-11-10', created_at: '2026-11-10T10:30:00',
      worker_code: '49-001', full_name: 'Test employee', shift: 'A',
      machine_no: 'TEST-01', product_code: 'P01', status: 'approved',
      dataSource: 'production_reports', isApprovedDatabaseRecord: true,
      calculationSnapshot: { trainingFactor: 1, standard: 500, workingTime: 12,
        actualTime: 10, deductionTime: 2, ok: 99, allNg: 1, countedNg: 1,
        enteredOutput: 100, adjustedOutput: 100, outputPerHour: 10,
        achievement: 0.2, ngRate: 0.01 },
      defects: defectCodes[code] ? [{ defect_type_code: defectCodes[code], defect_type_name: defectCodes[code], defect_quantity: 1 }] : [],
      work_type: code === 'CVK' ? 'TAIPP' : undefined,
      submitted_at: '2026-11-10T10:30:00',
      standard_output: 500, training_percent_snapshot: 100,
      extra_data: code === 'K1' ? { press_date: '2026-11-09', press_box_shift: 'BOX-A', deduction_work: 0, late_early_hours: 0, xlbv_deduction_worker: 0 } : {},
      deductions: []
    }] } } };
}
async function read(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  return workbook;
}
function compare(a, b) {
  assert.deepEqual(a.worksheets.map(s => [s.name,s.state]), b.worksheets.map(s => [s.name,s.state]));
  for (const left of a.worksheets) {
    const right = b.getWorksheet(left.name);
    assert.equal(left.rowCount, right.rowCount, left.name);
    assert.equal(left.columnCount, right.columnCount, left.name);
    for (let c = 1; c <= left.columnCount; c++) {
      assert.equal(!!left.getColumn(c).hidden, !!right.getColumn(c).hidden);
      assert.equal(left.getColumn(c).width, right.getColumn(c).width);
    }
    for (let r = 1; r <= left.rowCount; r++) {
      for (let c = 1; c <= left.columnCount; c++) {
        const x = left.getCell(r,c), y = right.getCell(r,c);
        if (left.name === '_KTC_SYNC' && x.address === 'A1') {
          const { generatedAt: tx, ...mx } = JSON.parse(String(x.value));
          const { generatedAt: ty, ...my } = JSON.parse(String(y.value));
          for (const timestamp of [tx, ty]) {
            assert.equal(typeof timestamp, 'string');
            assert.equal(new Date(timestamp).toISOString(), timestamp);
            assert.ok(Math.abs(Date.now() - Date.parse(timestamp)) < 60000);
          }
          assert.deepEqual(mx, my, left.name + '!' + x.address);
        } else {
          assert.deepEqual(x.value, y.value, left.name + '!' + x.address);
        }
        assert.equal(x.numFmt, y.numFmt, left.name + '!' + x.address);
      }
    }
  }
}
for (const code of Object.keys(defectCodes)) {
  test(code + ' real workbook Desktop/Web parity', async t => {
    let sourceStatus = 'approved';
    const original = Module._load;
    Module._load = function(request, parent, ...rest) {
      if (parent?.filename === adapterPath && request === '../controllers/companyExcelDataController') {
        return { _buildCompanyData: async (month, user, codes) => {
          assert.equal(month, '2026-11');
          assert.equal(user, actor);
          assert.deepEqual(codes, [code]);
          const data = payload(code);
          if (sourceStatus !== 'approved') {
            const report = data.processes[code].reports[0];
            report.status = sourceStatus;
            report.isApprovedDatabaseRecord = false;
          }
          return data;
        } };
      }
      return original.call(this, request, parent, ...rest);
    };
    delete require.cache[adapterPath];
    t.after(() => { Module._load = original; delete require.cache[adapterPath]; });
    const { buildWebV6Workbook } = require(adapterPath);
    for (const status of ['pending', 'rejected']) {
      sourceStatus = status;
      await assert.rejects(buildWebV6Workbook({ yearMonth: '2026-11', actor, processCode: code,
        templateProvider: createWebV6TemplateProvider(path.join(root,'backend/templates')) }));
    }
    sourceStatus = 'approved';
    const desktop = await buildWorkerSplit({ appPath: path.join(root,'desktop'),
      date: '2026-11-01', payload: payload(code) });
    const web = await buildWebV6Workbook({ yearMonth: '2026-11', actor, processCode: code,
      templateProvider: createWebV6TemplateProvider(path.join(root,'backend/templates')) });
    assert.equal(desktop.processes.length, 1);
    assert.equal(web.processCode, code);
    assert.equal(web.reportCount, 1);
    const a = await read(desktop.processes[0].buffer);
    const b = await read(web.buffer);
    compare(a,b);
    const sync = b.getWorksheet('_KTC_SYNC');
    if (!['SX3', 'CVK'].includes(code)) {
      assert.equal(sync.state, 'veryHidden');
      assert.equal(sync.getCell('A3').value, 101);
      const meta = JSON.parse(String(sync.getCell('A1').value));
      assert.equal(meta.processCode, code);
      assert.equal(meta.yearMonth, '2026-11');
      if (code === 'K1' || code === 'K2') {
        const sheet = b.getWorksheet(code === 'K1' ? 'KIỂM 1' : 'KIỂM 2');
        let row;
        sheet.eachRow(r => { if (r.getCell(2).value === '49-001') row = r; });
        assert.ok(row, 'inspection worker row');
        assert.equal(row.getCell(code === 'K1' ? 'D' : 'X').value, 'P01');
        const standard = row.getCell(code === 'K1' ? 'O' : 'Y').value;
        assert.equal(standard.result, code === 'K1' ? 5000 : 6000);
        if (code === 'K1') {
          assert.equal(row.getCell('H').value, 'BOX-A');
          assert.equal(row.getCell('J').value, 0);
          assert.equal(row.getCell('K').value, 0);
        }
      }
    } else {
      // Worker templates have a distinct layout; compare all cells above.
      assert.equal(!!sync, !!a.getWorksheet('_KTC_SYNC'));
      assert.ok(b.worksheets.some(sheet => sheet.state === 'visible' && sheet.rowCount > 0));
      const values = [];
      b.worksheets.filter(sheet => sheet.state === 'visible').forEach(sheet => sheet.eachRow(row => row.eachCell(cell => values.push(cell.value))));
      assert.ok(values.includes('49-001'), 'worker identity must survive export');
      assert.ok(values.includes(code === 'CVK' ? 'TPP' : 'P01'), 'product or canonical work-type identity must survive export');
      assert.ok(values.includes(101), 'numeric report ID must survive export');
      const sheet = b.getWorksheet(web.templateSheet);
      assert.ok(sheet);
      const header = sheet.getRow(web.headerRow);
      let idColumn;
      header.eachCell(cell => { if (String(cell.value).trim().toUpperCase() === 'ID') idColumn = cell.col; });
      assert.ok(idColumn, 'worker template ID header');
      let matched = false;
      sheet.eachRow(row => { if (row.number > web.headerRow && row.getCell(idColumn).value === 101) matched = true; });
      assert.ok(matched, 'report ID in mapped ID column');
      const cols = web.columnContract.cols;
      const reportRow = sheet.getRows(web.headerRow + 1, sheet.rowCount - web.headerRow)
        .find(row => row.getCell(idColumn).value === 101);
      assert.equal(reportRow.getCell(cols.submittedAt).value.toISOString(), '2026-11-10T10:30:00.000Z');
      assert.equal(reportRow.getCell(cols.training).value, 1);
    }
  });
}

test('Render repository-root packaging and approved-only SQL contract', () => {
  const render = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');
  assert.match(render, /rootDir: \./);
  assert.match(render, /npm ci --prefix backend/);
  assert.match(render, /NODE_PATH=.*backend\/node_modules/);
  const source = fs.readFileSync(path.join(root, 'backend/services/bulkCompanyExcelDataService.js'), 'utf8');
  assert.ok(source.includes("WHERE LOWER(TRIM(COALESCE(pr.status, ''))) = 'approved'"));
  for (const name of ['Workbook1.xlsx','03_MAU_KIEM_1.xlsx','04_MAU_KIEM_2.xlsx','Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx']) {
    assert.ok(fs.statSync(path.join(root, 'backend/templates', name)).size > 0);
  }
});

test('worker historical snapshot, missing versus zero standard, and overnight timestamp roundtrip', async () => {
  const provider = createWebV6TemplateProvider(path.join(root, 'backend/templates'));
  const data = payload('SX3');
  const base = data.processes.SX3.reports[0];
  data.processes.SX3.reports = [null, 0, 500].map((standard, i) => ({
    ...base, id: 201 + i, standard_output: standard, training_percent_snapshot: 0,
    training_percent: 100, total_time: 12, actual_time: 10,
    submitted_at: '2026-11-10T18:30:45Z'
  }));
  const result = await buildWorkerSplit({ date: '2026-11-01', payload: data, templateProvider: provider });
  const built = result.processes[0];
  const workbook = await read(built.buffer);
  const sheet = workbook.getWorksheet(built.templateSheet);
  const cols = built.columnContract.cols;
  for (const [i, expected] of [null, 0, 6000].entries()) {
    let row;
    sheet.eachRow(r => { if (r.getCell(cols.id).value === 201 + i) row = r; });
    assert.ok(row);
    assert.equal(row.getCell(cols.training).value, 0);
    assert.equal(row.getCell(cols.submittedAt).value.toISOString(), '2026-11-11T01:30:45.000Z');
    const value = row.getCell(cols.standard).value;
    assert.equal(value && typeof value === 'object' ? value.result : value, expected);
  }
});

test('Render-like clean Node subprocess loads private templates and exports real workbook', async () => {
  const { execFileSync } = require('node:child_process');
  const os = require('node:os');
  const privateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ktc-v6-private-'));
  const names = ['Workbook1.xlsx','03_MAU_KIEM_1.xlsx','04_MAU_KIEM_2.xlsx','Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx'];
  try {
    for (const name of names) fs.copyFileSync(path.join(root, 'backend/templates', name), path.join(privateRoot, name));
    const script = `
      const assert = require('node:assert/strict');
      const ExcelJS = require('exceljs');
      const path = require('node:path');
      const { createWebV6TemplateProvider } = require(path.resolve(process.cwd(), 'services/webV6TemplateProvider'));
      const { buildWorkerSplit } = require(path.resolve(process.cwd(), '../desktop/electron/excelExportContractPatch.v6.cjs'));
      (async () => {
        const provider = createWebV6TemplateProvider();
        for (const name of JSON.parse(process.env.KTC_TEST_TEMPLATE_NAMES)) {
          const workbook = new ExcelJS.Workbook();
          await workbook.xlsx.load(await provider.read(name));
          assert.ok(workbook.worksheets.length);
        }
        const result = await buildWorkerSplit({ date: '2026-11-01', payload: JSON.parse(process.env.KTC_TEST_PAYLOAD), templateProvider: provider });
        assert.equal(result.processes.length, 1);
        assert.equal(result.processes[0].processCode, 'GC');
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(result.processes[0].buffer);
        assert.equal(workbook.getWorksheet('_KTC_SYNC').getCell('A3').value, 101);
      })().catch(error => { console.error(error); process.exitCode = 1; });
    `;
    execFileSync(process.execPath, ['-e', script], {
      cwd: path.join(root, 'backend'),
      env: { ...process.env, NODE_PATH: path.join(root, 'backend/node_modules'),
        KTC_V6_TEMPLATE_ROOT: privateRoot, KTC_WEB_V6_EXCEL_ENABLED: 'false',
        KTC_TEST_TEMPLATE_NAMES: JSON.stringify(names), KTC_TEST_PAYLOAD: JSON.stringify(payload('GC')) },
      timeout: 60000, stdio: 'pipe'
    });
  } finally { fs.rmSync(privateRoot, { recursive: true, force: true }); }
});

// Static contract: repair-only columns must preserve missing versus zero and
// immutable approved training snapshots across the shared Desktop/Web builder.
test('V6 repair numeric fields preserve NULL versus zero and snapshot precedence in source', () => {
  const source = fs.readFileSync(path.join(root, 'desktop/electron/excelExportContractPatch.v6.cjs'), 'utf8');
  assert.match(source, /const optionalNumber = \(value\) => value === null \|\| value === undefined/);
  assert.match(source, /firstPresent\(report\.training_percent_snapshot, report\.training_percent\)/);
  assert.match(source, /setIfMapped\(row, cols\.standard, optionalNumber\(report\.standard_output\)\)/);
  assert.match(source, /setIfMapped\(row, cols\.ng, optionalNumber\(report\.tt_ng\)\)/);
  assert.match(source, /firstPresent\(report\.calculationSnapshot\?\.achievement_rate, report\.achievement_rate\)/);
  assert.doesNotMatch(source, /setIfMapped\(row, cols\.standard, Number\(report\.standard_output \?\? 0\)\)/);
});

test('approved legacy training fallback distinguishes missing master from explicit zero in source', () => {
  const source = fs.readFileSync(path.join(root, 'backend/services/bulkCompanyExcelDataService.js'), 'utf8');
  assert.match(source, /const hasMasterTraining = masterTraining !== null && masterTraining !== undefined/);
  assert.match(source, /String\(masterTraining\)\.trim\(\) !== ''/);
  assert.match(source, /report\.training_percent = hasMasterTraining && Number\.isFinite\(Number\(masterTraining\)\)/);
  assert.match(source, /report\.trainingSnapshotSource = hasMasterTraining && Number\.isFinite\(Number\(masterTraining\)\)/);
  assert.match(source, /COALESCE\(pr\.training_percent_snapshot, w\.training_percent, 100\)/);
});

test('V6 submission timestamp source falls back to creation, never approval time', () => {
  const source = fs.readFileSync(path.join(root, 'desktop/electron/workerReportTemplateLocal.v2.cjs'), 'utf8');
  assert.match(source, /set\(contract\.cols\.entryDate, asSubmissionDateTime\(report\.submitted_at \?\? report\.created_at_local \?\? report\.created_at \?\? report\.entry_date\)\)/);
  assert.doesNotMatch(source, /asSubmissionDateTime\(report\.approved_at\)/);
  assert.match(source, /cell\.value = asDateTime\(report\.submitted_at \?\? report\.created_at_local \?\? report\.created_at \?\? report\.entry_date\)/);
});

test('V6 visible and hidden submission timestamps share the Vietnam wall-clock conversion', () => {
  const source = fs.readFileSync(path.join(root, 'desktop/electron/workerReportTemplateLocal.v2.cjs'), 'utf8');
  assert.match(source, /function asSubmissionDateTime\(value\) \{[\s\S]*?return asDateTime\(value\);/);
  assert.match(source, /set\(contract\.cols\.entryDate, asSubmissionDateTime\(report\.submitted_at \?\? report\.created_at_local \?\? report\.created_at \?\? report\.entry_date\)\)/);
  assert.match(source, /cell\.value = asDateTime\(report\.submitted_at \?\? report\.created_at_local \?\? report\.created_at \?\? report\.entry_date\)/);
});

test('V6 timezone-less MySQL fractional seconds remain local wall-clock source', () => {
  const source = fs.readFileSync(path.join(root, 'desktop/electron/workerReportTemplateLocal.v2.cjs'), 'utf8');
  assert.match(source, /const plain = value\.trim\(\)\.match\(/);
  assert.ok(source.includes(String.raw`(?:\.\d{1,6})?`));
  assert.match(source, /if \(plain\) return new Date\(Date\.UTC\(/);
  assert.match(source, /return new Date\(date\.getTime\(\) \+ 7 \* 3600 \* 1000\)/);
});

test('approved legacy creation timestamp has DB-local string alias without overwriting raw created_at', () => {
  const source = fs.readFileSync(path.join(root, 'backend/services/bulkCompanyExcelDataService.js'), 'utf8');
  assert.ok(source.includes("DATE_FORMAT(pr.created_at, '%Y-%m-%d %H:%i:%s') AS created_at_local"));
  assert.ok(source.includes('pr.approved_at, pr.created_at, pr.updated_at'));
  const template = fs.readFileSync(path.join(root, 'desktop/electron/workerReportTemplateLocal.v2.cjs'), 'utf8');
  assert.ok(template.includes('report.submitted_at ?? report.created_at_local ?? report.created_at ?? report.entry_date'));
  assert.doesNotMatch(template, /asDateTime\(report\.approved_at\)/);
});
