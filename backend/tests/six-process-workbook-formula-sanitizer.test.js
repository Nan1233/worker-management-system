'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { buildSixProcessWorkbook, __test: { restoreVerifiedTemplateHeaders, stripExternalLinks } } = require('../services/sixProcessWorkbookExportService');

test('Workbook1 export removes broken and external formulas but preserves Office 2016 formulas', () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Mài');
  sheet.getCell('A1').value = { formula: 'IFERROR(VLOOKUP(C1,A:B,2,FALSE),"")' };
  sheet.getCell('A2').value = { formula: "VLOOKUP(C2,'[2]TỔNG ĐIỂM'!$C$6:$D$547,2,FALSE)" };
  sheet.getCell('A3').value = { formula: 'IFERROR(A3/#REF!,0)' };
  sheet.getCell('A4').value = { formula: 'IFERROR(A4+#NAME?,0)' };
  sheet.getCell('A5').value = { formula: 'SUM(Table1[Output])' };

  assert.equal(stripExternalLinks(workbook), 3);
  assert.equal(sheet.getCell('A1').value.formula, 'IFERROR(VLOOKUP(C1,A:B,2,FALSE),"")');
  assert.equal(sheet.getCell('A2').value, null);
  assert.equal(sheet.getCell('A3').value, null);
  assert.equal(sheet.getCell('A4').value, null);
  assert.equal(sheet.getCell('A5').value.formula, 'SUM(Table1[Output])');
});

test('DO export restores verified Kiểm kho header and maps its deduction value', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Đo');
  sheet.getCell('Z1').value = { formula: '#REF!' };
  restoreVerifiedTemplateHeaders(sheet, 'DO');
  assert.equal(sheet.getCell('Z1').value, 'kiểm kho');

  const exportRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ktc-do-xlsx-'));
  try {
    const result = await buildSixProcessWorkbook([{
      process_code: 'DO',
      worker_code: 'TEST-DO',
      full_name: 'Synthetic worker',
      work_date: '2026-12-01',
      shift: 'A',
      total_time: 8,
      actual_time: 7,
      actual_output: 100,
      tt_ok: 100,
      tt_ng: 0,
      standard_output: 100,
      deductions: [{ deduction_name: 'kiểm kho', hours: 1 }]
    }], '2026-12', { exportRoot });

    const exported = new ExcelJS.Workbook();
    await exported.xlsx.readFile(result.archivePath);
    const outputSheet = exported.getWorksheet('Đo');
    assert.equal(outputSheet.getCell('Z1').value, 'kiểm kho');
    assert.equal(outputSheet.getCell('Z3').value, 1);
    assert.equal(result.removedBrokenFormulas, 0);
  } finally {
    await fs.rm(exportRoot, { recursive: true, force: true });
  }
});

