'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = (relative) => fs.readFileSync(path.resolve(root, relative), 'utf8');

test('approved reports page size is 20 in frontend bundled into EXE', () => {
  const approved = source('../frontend/src/pages/manager/ApprovedReports.tsx');
  assert.match(approved, /getApprovedReports\(\{\s*\.\.\.filters,\s*page,\s*pageSize:\s*20\s*\}\)/);
  const build = source('scripts/buildBundledFrontend.cjs');
  assert.match(build, /build:cloudflare:test/);
  assert.match(build, /fs\.cpSync\(source, output/);
  const pkg = JSON.parse(source('package.json'));
  assert.ok(pkg.build.files.includes('frontend/dist/**/*'));
  assert.match(pkg.scripts['dist:portable:bundled-fe'], /ktcBundledFrontend=true/);
  assert.match(pkg.scripts['dist:setup:bundled-fe'], /ktcBundledFrontend=true/);
});

test('Excel v6 builder is imported explicitly without rewriting main source', async () => {
  const launcher = source('electron/launcher.cjs');
  const v6 = source('electron/excelExportContractPatch.v6.cjs');
  const main = source('electron/main.cjs');
  assert.doesNotMatch(v6, /patchMainSource|Module\._extensions|module\._compile/);
  // Execute the actual lazy dispatcher declaration, without booting Electron or
  // importing ExcelJS. The existing workbook-worker parity suite exercises real exports.
  const vm = require('node:vm');
  const declaration = main.match(/const buildSplitMonthlyWorkbooksLocal = ([\s\S]*?);/);
  assert.ok(declaration, 'missing export dispatcher');
  assert.match(main, /await buildSplitMonthlyWorkbooksLocal\(\{/);
  for (const flag of [undefined, 'false', 'true', 'TRUE']) {
    const calls = [];
    const options = { appPath: 'fixture', date: '2026-12-01', payload: { synthetic: true }, onStageTiming() {}, onTemplateLoaded() {} };
    const result = { summary: null, processes: [], expectedFileCount: 0 };
    const expected = flag === 'true' ? './excelExportWorker.cjs' : './excelExportContractPatch.v6.cjs';
    const method = flag === 'true' ? 'buildInWorker' : 'buildWorkerSplit';
    const dispatch = vm.runInNewContext(declaration[1], {
      process: { env: flag === undefined ? {} : { KTC_EXCEL_WORKER: flag } },
      require(name) {
        calls.push(name);
        assert.equal(name, expected);
        return { [method]: async (received) => { assert.strictEqual(received, options); return result; } };
      }
    });
    assert.deepEqual(calls, [], 'engine must not load before export');
    assert.strictEqual(await dispatch(options), result);
    assert.deepEqual(calls, [expected]);
  }
  assert.match(main, /const primarySuccess =/);
  assert.doesNotMatch(launcher, /require\(['"]\.\/excelReportDateSubmissionPatch\.cjs/);
  assert.doesNotMatch(source('electron/excelReportDateSubmissionPatch.cjs'), /Module\._extensions|module\._compile/);
  assert.match(source('electron/workerReportTemplateLocal.v2.cjs'), /asSubmissionDateTime\(report\.submitted_at\)/);
  const order = [
    "require('./excelExportContractPatch.v5.cjs')",
    "require('./compactGcExcelPatch.cjs')",
    "require('./excelExportContractPatch.v6.cjs')",
    "require('./main.cjs')"
  ];
  for (let i = 0; i < order.length - 1; i++) {
    assert.ok(launcher.indexOf(order[i]) >= 0, 'Missing patch: ' + order[i]);
    assert.ok(launcher.indexOf(order[i]) < launcher.indexOf(order[i + 1]), 'Patch order changed: ' + order[i]);
  }
});

test('unpacked FE build bypasses repeated portable extraction', () => {
  const pkg = JSON.parse(source('package.json'));
  assert.match(pkg.scripts['dist:folder:bundled-fe'], /--win dir/);
  assert.match(pkg.scripts['dist:folder:bundled-fe'], /ktcBundledFrontend=true/);
});
