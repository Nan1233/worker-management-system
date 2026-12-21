'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const target = require.resolve('../services/templateDrivenProcessExcelExportService');

test('process export feature flag, identity, scope and output contract', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ktc-v6-integration-'));
  const previous = process.env.KTC_WEB_V6_EXCEL_ENABLED;
  const original = Module._load;
  let matches = [{ id: 1 }], failure = null, legacyCalls = 0, v6Calls = 0;
  const actor = { id: 42, role: 'manager' };
  Module._load = function(request, parent, ...rest) {
    if (parent?.filename === target) {
      if (request === '../config/db') return { query(sql, params, cb) {
        cb(null, sql.includes('FROM processes') ? matches : []);
      } };
      if (request === './sixProcessWorkbookExportService') return {
        buildSixProcessWorkbook: async () => { legacyCalls++; return { legacy: true }; }
      };
      if (request === './webV6TemplateProvider') return {
        createWebV6TemplateProvider: () => ({ read: async () => Buffer.from('template') })
      };
      if (request === './webV6ExcelExportAdapter') return {
        buildWebV6Workbook: async args => {
          v6Calls++;
          assert.equal(args.actor, actor);
          assert.equal(args.processCode, 'GC');
          if (failure) throw failure;
          return { buffer: Buffer.from('workbook'), processCode: 'GC', reportCount: 7,
            fileName: 'gc.xlsx', templateFile: 'Workbook1.xlsx', templateSheet: 'Gia công' };
        }
      };
    }
    return original.call(this, request, parent, ...rest);
  };
  delete require.cache[target];
  t.after(async () => {
    Module._load = original;
    delete require.cache[target];
    if (previous === undefined) delete process.env.KTC_WEB_V6_EXCEL_ENABLED;
    else process.env.KTC_WEB_V6_EXCEL_ENABLED = previous;
    await fs.rm(root, { recursive: true, force: true });
  });
  const { buildTemplateDrivenProcessWorkbook: run } = require(target);
  const opts = { actor, processId: 1, processCode: 'GC', exportRoot: root };
  delete process.env.KTC_WEB_V6_EXCEL_ENABLED;
  assert.deepEqual(await run([], '2026-12', opts), { legacy: true });
  assert.equal(v6Calls, 0);
  process.env.KTC_WEB_V6_EXCEL_ENABLED = 'true';
  await assert.rejects(run([], '2026-12', { ...opts, actor: null }), { statusCode: 403 });
  await assert.rejects(run([], '2026-12', { ...opts, processId: 2 }), { statusCode: 403 });
  matches = [{ id: 1 }, { id: 2 }];
  await assert.rejects(run([], '2026-12', opts), { statusCode: 403 });
  assert.equal(v6Calls, 0);
  matches = [{ id: 1 }];
  failure = Object.assign(new Error('scope denied'), { statusCode: 403 });
  await assert.rejects(run([], '2026-12', opts), e => e === failure);
  failure = new Error('template unavailable');
  await assert.rejects(run([], '2026-12', opts), e => e === failure);
  assert.equal(legacyCalls, 1);
  failure = null;
  const result = await run([], '2026-12', opts);
  assert.equal(result.reportCount, 7);
  assert.equal(result.processCode, 'GC');
  assert.deepEqual(await fs.readFile(result.archivePath), Buffer.from('workbook'));
  assert.equal(legacyCalls, 1);
});
