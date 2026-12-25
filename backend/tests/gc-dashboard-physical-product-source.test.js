'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const backend = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'dashboardController.js'), 'utf8');
const frontend = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'src', 'pages', 'manager', 'Statistics.tsx'), 'utf8');

test('Dashboard physical product KH TT reads approved event rows without joining worker participation', () => {
  const start = backend.indexOf('const [physicalProductRows]');
  const end = backend.indexOf('const machineScope=', start);
  assert.ok(start > 0 && end > start);
  const query = backend.slice(start, end);
  assert.match(query, /FROM machine_production_events e/);
  assert.match(query, /e.status='approved'/);
  assert.match(query, /SUM\(e.physical_counted_output\)/);
  assert.match(query, /SUM\(e.maximum_output\)/);
  assert.doesNotMatch(query, /JOIN production_report_machine_lines/);
  assert.match(query, /physicalProductScope\.clause/);
});

test('Dashboard keeps physical product output separate from report-line product output', () => {
  assert.match(backend, /physical_product_summary=physicalProductSummary/);
  assert.match(backend, /product_summary:productRows\.map/);
  assert.match(frontend, /physical-product/);
  assert.match(frontend, /PhysicalProductTable rows=\{summary\.physical_product_summary\}/);
  assert.match(frontend, /r\.quantity==null\|\|r\.planned_quantity==null/);
});
