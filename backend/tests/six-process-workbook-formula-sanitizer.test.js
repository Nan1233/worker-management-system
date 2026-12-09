'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { __test: { stripExternalLinks } } = require('../services/sixProcessWorkbookExportService');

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

