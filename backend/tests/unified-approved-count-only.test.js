const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const controller = fs.readFileSync(require.resolve('../controllers/managerApprovedReportsController'), 'utf8');
const service = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/services/productionService.ts'), 'utf8');
const page = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/pages/manager/ApprovedReports.tsx'), 'utf8');
test('count-only returns after scoped count and before detail query', () => {
  const count = controller.indexOf('const [countRows]');
  const fast = controller.indexOf('req.query?.count_only');
  const detail = controller.indexOf('const [dataRows]');
  assert.ok(count >= 0 && fast > count && detail > fast);
  assert.match(controller.slice(fast, detail), /include_meta/);
  assert.match(controller.slice(fast, detail), /data: \[\]/);
});
test('count-only cache keys differ from ordinary page keys', () => {
  assert.match(service, /filters\.countOnly===true\?1:0/);
  assert.match(service, /count_only:filters\.countOnly===true\?1:undefined/);
  assert.match(page, /includeMeta: false, countOnly: true/);
});
