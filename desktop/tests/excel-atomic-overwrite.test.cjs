'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const workbook = Buffer.from('504b030401020304', 'hex');

async function fixture(t, { stagedRead = fs.readFile, readExcelChanges } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ktc-excel-write-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, 'report.xlsx');
  const source = await fs.readFile(path.join(__dirname, '../electron/main.cjs'), 'utf8');
  const start = source.indexOf('async function atomicOverwrite(');
  const end = source.indexOf('async function logPendingFiles(', start);
  assert.ok(start >= 0 && end > start);
  const overwrite = vm.runInNewContext(source.slice(start, end) + '\natomicOverwrite', {
    Buffer, path, process, randomUUID,
    fs: { ...fs, readFile: stagedRead },
    RETRY_COUNT: 1,
    backupExistingExcel: async () => null,
    excelDbSyncState: new Map(),
    importReceiptPath: file => file + '.receipt',
    readExcelChanges
  });
  return { root, filePath, write: () => overwrite(filePath, workbook, '2026-12-01', root) };
}

test('atomic overwrite saves the verified staged workbook', async t => {
  const { root, filePath, write } = await fixture(t);
  assert.equal((await write()).saved, true);
  assert.deepEqual(await fs.readFile(filePath), workbook);
  assert.deepEqual(await fs.readdir(root), ['report.xlsx']);
});

test('atomic overwrite rejects changed staged bytes and keeps the original workbook', async t => {
  const { root, filePath, write } = await fixture(t, {
    readExcelChanges: async () => ({ managed: false, changes: [] }),
    stagedRead: async file => {
      const bytes = await fs.readFile(file);
      bytes[bytes.length - 1] ^= 1;
      return bytes;
    }
  });
  const original = Buffer.from('original');
  await fs.writeFile(filePath, original);
  await assert.rejects(write, { code: 'EXCEL_STAGE_VERIFY_FAILED' });
  assert.deepEqual(await fs.readFile(filePath), original);
  assert.deepEqual(await fs.readdir(root), ['report.xlsx']);
});

test('atomic overwrite preserves existing workbooks with an incompatible sync layout', async t => {
  const { root, filePath, write } = await fixture(t, {
    readExcelChanges: async () => {
      throw Object.assign(new Error('Workbook thiếu cột ID'), { code: 'EXCEL_SYNC_LAYOUT_INCOMPATIBLE' });
    }
  });
  const original = Buffer.from('existing inspection workbook');
  await fs.writeFile(filePath, original);
  await assert.rejects(write, {
    code: 'EXCEL_SYNC_LAYOUT_INCOMPATIBLE',
    message: /Workbook thiếu cột ID.*sao lưu và đối chiếu/
  });
  assert.deepEqual(await fs.readFile(filePath), original);
  assert.deepEqual(await fs.readdir(root), ['report.xlsx']);
});
