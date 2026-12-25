'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = p => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');

test('Web V6 gets fresh approved actor-scoped data via bulk loader, not old process report projection', () => {
  const controller = read('backend/controllers/companyExcelDataController.js');
  const adapter = read('backend/services/webV6ExcelExportAdapter.js');
  const bulk = read('backend/services/bulkCompanyExcelDataService.js');
  const service = read('backend/services/templateDrivenProcessExcelExportService.js');
  assert.match(service, /buildV6ProcessWorkbook\(yearMonth, options\)/);
  assert.match(adapter, /_buildCompanyData\(yearMonth, actor, \[code\]\)/);
  assert.match(controller, /loadBulkCompanyReports/);
  assert.match(bulk, /gcPhysicalEventOutput = calculateGcPhysicalEventOutput/);
  assert.match(bulk, /data\.physicalMachineEvents = page \? pagePhysicalEvents : \(physicalEventsByProcess\.get\(processKey\) \|\| \[\]\)/);
});

test('Web V6 preserves worker report visible columns and separate physical audit worksheet', () => {
  const adapter = read('backend/services/webV6ExcelExportAdapter.js');
  const patch = read('desktop/electron/excelExportContractPatch.v6.cjs');
  const workbook = read('desktop/electron/monthlyWorkbookLocal.cjs');
  const template = read('desktop/electron/originalProcessExcelTemplate.cjs');
  assert.match(adapter, /buildWorkerSplit/);
  assert.match(patch, /buildOriginalProcessWorkbookLocal/);
  assert.match(workbook, /renderOriginalProcessTemplate/);
  assert.match(workbook, /addPhysicalMachineEventsMetadata\(original.workbook, processData\)/);
  assert.match(template, /const snapshot=helpers.reportSnapshot\(report/);
  assert.doesNotMatch(template, /gcPhysicalEventOutput/);
});

test('Web V6 refuses unsplit multi-machine GC worker report rows', () => {
  const patch = read('desktop/electron/excelExportContractPatch.v6.cjs');
  assert.match(patch, /lineNames.length > 1/);
  assert.match(patch, /Không thể xuất GC/);
});

test('bulk linked-event hydration includes physical counted quantity independently of worker credit', () => {
  const bulk = read('backend/services/bulkCompanyExcelDataService.js');
  assert.match(bulk, /status,physical_ok_quantity,physical_ng_quantity,physical_counted_output,physical_total_output,machine_time_hours/);
  assert.match(bulk, /gcPhysicalEventOutput = calculateGcPhysicalEventOutput\(machineLines, eventMap, physicalOutputContext\)/);
});


test('paged bulk export includes each linked approved physical event only on its first eligible page', () => {
  const bulk = read('backend/services/bulkCompanyExcelDataService.js');
  assert.match(bulk, /const pagePhysicalEvents = \[\]/);
  assert.match(bulk, /physicalOutputContext\.seenEvents\.add\(id\)/);
  assert.match(bulk, /!physicalOutputContext\.seenEvents\.has\(id\)/);
  assert.match(bulk, /gcPhysicalEventOutput\.total_output !== null/);
  assert.match(bulk, /pagePhysicalEvents\.push\(event\)/);
  assert.match(bulk, /data\.physicalMachineEvents = page \? pagePhysicalEvents/);
  assert.match(bulk, /page \? Promise\.resolve\(\[\]\) : query\(/);
});

test('bulk export declares complete monthly ledger only for unpaged mode', () => {
  const bulk = read('backend/services/bulkCompanyExcelDataService.js');
  assert.match(bulk, /data\.physicalMachineEventsComplete = !page/);
  assert.match(bulk, /PAGE_LINKED_APPROVED_EVENTS/);
  assert.match(bulk, /MONTH_APPROVED_EVENTS/);
});
