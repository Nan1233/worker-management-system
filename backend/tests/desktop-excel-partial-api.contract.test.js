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
  assert.match(service, /perProcess:\s*true/);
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

test('monthly export reuses joined timestamps and physical events without changing the Desktop API', () => {
  const controller = source('controllers/companyExcelDataController.js');
  const service = source('services/bulkCompanyExcelDataService.js');
  assert.match(service, /DATE_FORMAT\(temp\.created_at, '%Y-%m-%d %H:%i:%s'\) AS submitted_at/);
  assert.doesNotMatch(controller, /enrichCompanySubmissionTimestamps|await attachSubmissionTimestamps/);
  assert.match(service, /physicalMachineEvents\.filter\(event => linkedIds\.has/);
  assert.match(service, /companyDetailChunks\(missingEventIds, page\)/);
  assert.match(service, /WHERE status='approved' AND id IN/);
  assert.match(controller, /isWorker \? 1 : MAX_CACHE_ENTRIES/);
  assert.match(controller, /processes: processData/);
  assert.match(controller, /calculationContractVersion: 2/);
});

test('full monthly Excel detail reads use bounded larger batches without changing page mode', () => {
  const vm = require('node:vm');
  const service = source('services/bulkCompanyExcelDataService.js');
  const helper = service.match(/function companyDetailChunks\(values, page\) \{[\s\S]*?\n\}/)[0];
  const chunks = vm.runInNewContext(helper + '\ncompanyDetailChunks', { process: { env: {} }, chunkArray: (ids) => [ids.slice(0, 500), ids.slice(500)] });
  const ids = Array.from({length: 5000}, (_, i) => i + 1);
  assert.equal(chunks(ids, null).length, 1);
  assert.deepEqual(Array.from(chunks(ids, null)[0]), ids);
  const larger = chunks([...ids, 5001], null);
  assert.equal(larger.length, 2);
  assert.equal(larger[1][0], 5001);
  assert.equal(chunks(ids.slice(0, 501), true).length, 2);
  for (const name of ['reportIds', 'sourceTempIds', 'missingEventIds']) {
    assert.ok(service.includes('companyDetailChunks(' + name + ', page)'));
  }
});
