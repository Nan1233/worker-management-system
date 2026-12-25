'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const service = file => fs.readFileSync(path.join(__dirname, '..', 'services', file), 'utf8');

test('monthly, process and bulk Excel sources attach a separate physical event projection', () => {
  for (const file of ['monthlyExcelService.js', 'processExcelExportService.js', 'bulkCompanyExcelDataService.js']) {
    const source = service(file);
    assert.match(source, /calculateGcPhysicalEventOutput/);
    assert.match(source, /gcPhysicalEventOutput/);
    assert.match(source, /physicalOutputContext = \{ seenEvents: new Set\(\) \}/);
    assert.doesNotMatch(source, /report\.actual_output\s*=\s*gcPhysicalEventOutput/);
  }
});

test('bulk pagination seeds event output identity from prior approved reports', () => {
  const source = service('bulkCompanyExcelDataService.js');
  assert.match(source, /physicalOutputContext\.seenEvents\.add\(id\)/);
  assert.match(source, /pr\.id <= \?/);
  assert.match(source, /machine_event_id IN/);
});

test('monthly loader selects authoritative event output snapshots, not worker lines', () => {
  const source = service('monthlyExcelService.js');
  assert.match(source, /physical_ok_quantity,physical_ng_quantity,physical_total_output/);
  assert.match(source, /WHERE status='approved'/);
});

test('bulk hydration fetches event quantities for linked reports even in page mode', () => {
  const source = service('bulkCompanyExcelDataService.js');
  assert.match(source, /SELECT id,process_id,machine_id,machine_code,product_code,work_date,shift,status,physical_ok_quantity,physical_ng_quantity,physical_total_output/);
  assert.match(source, /const eventMap = new Map\(eventRows/);
  assert.match(source, /calculateGcPhysicalEventOutput\(machineLines, eventMap, physicalOutputContext\)/);
});
