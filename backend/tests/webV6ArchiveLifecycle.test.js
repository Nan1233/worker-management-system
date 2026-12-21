'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { Writable } = require('node:stream');

test('V6 archive repeat, overlap, exclusive write and response cleanup', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ktc-archive-'));
  const servicePath = require.resolve('../services/templateDrivenProcessExcelExportService');
  const controllerPath = require.resolve('../controllers/desktopExcelExportController');
  const original = Module._load;
  const oldFlag = process.env.KTC_WEB_V6_EXCEL_ENABLED;
  process.env.KTC_WEB_V6_EXCEL_ENABLED = 'true';
  let result;
  let failWrite = false;
  Module._load = function(request, parent, ...rest) {
    if (parent?.filename === servicePath) {
      if (request === '../config/db') return { query: (sql, params, cb) => cb(null, [{ id: 1 }]) };
      if (request === './webV6ExcelExportAdapter') return { buildWebV6Workbook: async () => ({ buffer: Buffer.from('archive'), fileName: 'same.xlsx' }) };
      if (request === './webV6TemplateProvider') return { createWebV6TemplateProvider: () => ({}) };
      if (request === 'node:fs/promises') return { ...fs, writeFile: async (file, bytes, opts) => {
        assert.equal(opts.flag, 'wx');
        if (failWrite) { await fs.writeFile(file, bytes, opts); throw Error('injected write failure'); }
        return fs.writeFile(file, bytes, opts);
      } };
    }
    if (parent?.filename === controllerPath) {
      if (request === '../services/excelExportJobManager') return { run: async () => result };
      if (request === '../services/processAuthorizationService') return { assertProcessScope: async () => {} };
      if (request === '../config/db') return {};
    }
    return original.call(this, request, parent, ...rest);
  };
  const oldEndpoint = process.env.ENABLE_PROCESS_EXCEL_EXPORT;
  process.env.ENABLE_PROCESS_EXCEL_EXPORT = 'true';
  t.after(async () => {
    Module._load = original;
    for (const [key, value] of [['KTC_WEB_V6_EXCEL_ENABLED', oldFlag], ['ENABLE_PROCESS_EXCEL_EXPORT', oldEndpoint]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    delete require.cache[servicePath]; delete require.cache[controllerPath];
    await fs.rm(root, { recursive: true, force: true });
  });
  const { buildTemplateDrivenProcessWorkbook: build } = require(servicePath);
  const { exportProcess } = require(controllerPath);
  const options = { actor: { id: 1 }, processId: 1, processCode: 'GC', exportRoot: root, fileName: 'same.xlsx' };
  const baseline = path.join(root, 'same.xlsx');
  await fs.writeFile(baseline, 'old', { flag: 'wx' });
  await assert.rejects(fs.writeFile(baseline, 'new', { flag: 'wx' }), { code: 'EEXIST' });
  const [a,b] = await Promise.all([build([], '2026-11', options), build([], '2026-11', options)]);
  assert.notEqual(a.archivePath, b.archivePath);
  assert.equal(a.fileName, b.fileName);
  const req = { body: { date: '2026-11-01', processId: 1 }, user: options.actor };
  async function send(archive, fail) {
    result = { path: archive.archivePath, archiveDirectory: archive.archiveDirectory, fileName: archive.fileName, processName: 'GC' };
    const res = new Writable({ write(chunk, enc, cb) { cb(fail ? Error('stream failure') : null); } });
    res.status = () => res; res.setHeader = () => {}; res.headersSent = true;
    await exportProcess(req, res);
    await assert.rejects(fs.stat(archive.archiveDirectory), { code: 'ENOENT' });
  }
  await send(a, false);
  assert.equal(await fs.readFile(b.archivePath, 'utf8'), 'archive');
  await send(b, true);
  const c = await build([], '2026-11', options);
  await send(c, false);
  failWrite = true;
  await assert.rejects(build([], '2026-11', options), /injected write failure/);
  assert.deepEqual(await fs.readdir(root), ['same.xlsx']);
  assert.equal(await fs.readFile(baseline, 'utf8'), 'old');
});
