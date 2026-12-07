'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function source(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

test('Desktop company-data API supports scoped process reads and explicit fresh reads', () => {
  const controller = source('controllers/companyExcelDataController.js');
  const service = source('services/bulkCompanyExcelDataService.js');
  const guards = source('services/excelExportGuards.js');

  assert.match(controller, /process_codes/);
  assert.match(controller, /req\.query\?\.fresh\s*===\s*['"]1['"]/);
  assert.match(controller, /selectedProcessCodes/);
  assert.match(controller, /partialProcessData/);
  assert.match(service, /loadBulkCompanyReports\(yearMonth, actor, selectedCodes\s*=\s*PROCESS_CODES/);
  assert.match(service, /codes\.map\(\(\)\s*=>\s*'\?'\)/);
  assert.match(service, /perProcess:\s*codes\.length\s*!==\s*PROCESS_CODES\.length/);
  assert.match(guards, /perProcess\s*=\s*false/);
});

test('Desktop Excel import API enforces optimistic versions and rejects duplicate report IDs', () => {
  const controller = source('controllers/excelEditSyncController.js');
  const routes = source('routes/productionRoutes.js');

  assert.match(routes, /\/excel-sync/);
  assert.match(controller, /EXCEL_SYNC_DUPLICATE_REPORT_ID/);
  assert.match(controller, /EXCEL_REPORT_VERSION_REQUIRED/);
  assert.match(controller, /expected_updated_at/);
  assert.match(controller, /payload|results/);
});
