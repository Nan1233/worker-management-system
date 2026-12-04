'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '../..');
const resolver = fs.readFileSync(path.join(root, 'backend/services/standardResolutionService.js'), 'utf8');
const lookupModel = fs.readFileSync(path.join(root, 'backend/models/productStandardLookupModel.js'), 'utf8');
const model = fs.readFileSync(path.join(root, 'backend/models/productStandardModel.js'), 'utf8');
const lookup = fs.readFileSync(path.join(root, 'backend/services/productStandardLookupService.js'), 'utf8');
const controller = fs.readFileSync(path.join(root, 'backend/controllers/productStandardController.js'), 'utf8');
const validation = fs.readFileSync(path.join(root, 'backend/services/reportBusinessValidationService.js'), 'utf8');

test('GC work type comes from the machine master, never from a machine-code prefix range', () => {
  assert.match(resolver, /gcWorkTypeLabel\(machine\?\.gc_work_type\)/);
  assert.doesNotMatch(resolver, /\^ML\(\?:\[1-9\]\|1\\d\|20\)\$/);
  assert.doesNotMatch(resolver, /\^C\(\?:\[1-9\]\|1\[0-2\]\)\$/);
  assert.doesNotMatch(resolver, /inferGcWorkType/);
});

test('GC resolver fails closed on conflicting canonical standards without retired aliases', () => {
  assert.doesNotMatch(resolver, /pickHighestDuplicateProductRow/);
  assert.match(resolver, /normalizedWorkType && pid!==1/);
  assert.match(resolver, /STANDARD_EFFECTIVE_RANGE_CONFLICT/);
  // product_aliases was retired: only explicit product_code / encoding_code may resolve.
  assert.doesNotMatch(resolver, /FROM product_aliases/i);
  assert.match(resolver, /BINARY TRIM\(product_code\)/);
  assert.match(resolver, /createProductStandardLookup\(/);
  assert.doesNotMatch(lookupModel, /FROM product_aliases/i);
  assert.match(lookupModel, /BINARY TRIM\(product_code\)/);
  assert.match(lookupModel, /BINARY TRIM\(encoding_code\)/);
  assert.match(resolver, /HISTORICAL_STANDARD_NOT_FOUND/);
  assert.match(lookup, /resolveStandard/);
  assert.doesNotMatch(model, /standardResolutionService|resolveByMachineAndProduct/);
});

test('standard-resolution API uses the shared resolver and no parallel machine-standard SQL path', () => {
  const route = controller.slice(controller.indexOf('exports.resolveProductStandard = async'));
  assert.match(route, /productStandardLookupService\.resolveByMachineAndProduct/);
  assert.doesNotMatch(route, /FROM product_machine_standards pms/i);
  assert.match(route, /INVALID_STANDARD_VALUE/);
});

test('report validation takes Cắt/Lồng from the machine master and never infers it when data is missing', () => {
  assert.match(validation, /gcWorkTypeLabel\(machines\[0\]\?\.gc_work_type\)/);
  assert.doesNotMatch(validation, /\^ML\(\?:\[1-9\]\|1\\d\|20\)\$/);
  assert.doesNotMatch(validation, /\^C\(\?:\[1-9\]\|1\[0-2\]\)\$/);
  assert.doesNotMatch(validation, /normalizedMachineNo\s*\?[^;]*:\s*"Lồng"/);
});
