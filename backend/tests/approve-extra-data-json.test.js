const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('approve-selected serializes extra_data before inserting into production_reports JSON column', () => {
  const file = path.join(__dirname, '..', 'models', 'productionTempApprovalModel.js');
  const source = fs.readFileSync(file, 'utf8');

  assert.match(source, /function serializeExtraData\(value\)/);
  assert.match(source, /return serializeExtraDataValue\(value\)/);
  const {serializeExtraData} = require('../utils/serializeReportExtraData');
  const extra = {gc_kqd_first_v1:[{machine_code:'M1',product_code:'P1',quantity:12}],other:true};
  assert.deepEqual(JSON.parse(serializeExtraData(extra)),extra);
  assert.deepEqual(JSON.parse(serializeExtraData(JSON.stringify(extra))),extra);
  assert.match(source, /serializeExtraData\(item\.extra_data\)/);
  assert.doesNotMatch(source, /item\.extra_data\s*\|\|\s*null/);
});
