'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fsNative = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createAtomicOverwrite } = require('../electron/atomicWorkbookOverwrite.cjs');

const RETRY_COUNT = 4;
const OLD = Buffer.from('original-workbook-bytes');
const NEXT = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x10, 0x20, 0x30, 0x40, 0x50]);
const SYNC_DATE = '2026-12-09';

async function makeHarness({ fsOverrides = {} } = {}) {
  const root = await fsNative.mkdtemp(path.join(os.tmpdir(), 'ktc-ex01-'));
  const target = path.join(root, 'exports', 'GC', 'report.xlsx');
  const backupRoot = path.join(root, 'backups');
  await fsNative.mkdir(path.dirname(target), { recursive: true });
  const calls = { rename: [], waits: [], logs: [] };
  let uuid = 0;

  const backupExistingExcel = async filePath => {
    try { await fsNative.access(filePath); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    await fsNative.mkdir(backupRoot, { recursive: true });
    const backupPath = path.join(backupRoot, 'report-before-overwrite.xlsx');
    await fsNative.copyFile(filePath, backupPath);
    return backupPath;
  };

  const adapter = new Proxy(fsNative, {
    get(targetFs, property) {
      if (property === 'rename') {
        return async (from, to) => {
          calls.rename.push({ from, to });
          if (fsOverrides.rename) return fsOverrides.rename(from, to, fsNative.rename.bind(fsNative));
          return fsNative.rename(from, to);
        };
      }
      if (Object.prototype.hasOwnProperty.call(fsOverrides, property)) return fsOverrides[property];
      const value = Reflect.get(targetFs, property, targetFs);
      return typeof value === 'function' ? value.bind(targetFs) : value;
    }
  });

  const atomicOverwrite = createAtomicOverwrite({
    fs: adapter,
    path,
    processId: 4242,
    randomUUID: () => `test-${++uuid}`,
    readExcelChanges: async () => ({ managed: false, changes: [] }),
    excelDbSyncState: new Map(),
    createHash,
    hasImportReceipt: async () => false,
    backupExistingExcel,
    importReceiptPath: filePath => `${filePath}.receipt.json`,
    writeLog: async (...args) => { calls.logs.push(args); },
    normalizeError: error => ({ code: error?.code, message: error?.message }),
    wait: async ms => { calls.waits.push(ms); },
    retryCount: RETRY_COUNT,
    retryDelayMs: 1
  });

  return {
    root, target, backupRoot, calls, atomicOverwrite,
    async seedOld() { await fsNative.writeFile(target, OLD); },
    async files() { return (await fsNative.readdir(path.dirname(target))).sort(); },
    async backupFiles() {
      try { return await fsNative.readdir(backupRoot); }
      catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    },
    async readBackup() {
      const names = await this.backupFiles();
      return names.length ? fsNative.readFile(path.join(backupRoot, names[0])) : null;
    },
    async cleanup() { await fsNative.rm(root, { recursive: true, force: true }); }
  };
}

function tmpName(files) { return files.filter(name => name.endsWith('.tmp')); }
function pendingName(files) { return files.filter(name => name.endsWith('.pending.xlsx')); }

test('01 new workbook writes successfully with no backup, temp or pending residue', async t => {
  const h = await makeHarness(); t.after(h.cleanup);
  const result = await h.atomicOverwrite(h.target, NEXT, SYNC_DATE, h.root);
  assert.deepEqual(result, { saved: true, pendingPath: null, backupPath: null });
  assert.deepEqual(await fsNative.readFile(h.target), NEXT);
  assert.deepEqual(await h.backupFiles(), []);
  assert.deepEqual(tmpName(await h.files()), []);
  assert.deepEqual(pendingName(await h.files()), []);
  assert.equal(h.calls.rename.length, 1);
});

test('02 overwrite preserves exact pre-write backup and clears stale pending on success', async t => {
  const h = await makeHarness(); t.after(h.cleanup);
  await h.seedOld();
  await fsNative.writeFile(`${h.target}.pending.xlsx`, Buffer.from('old-pending'));
  await fsNative.writeFile(`${h.target}.4242.previous.pending.xlsx`, Buffer.from('older-versioned-pending'));
  const result = await h.atomicOverwrite(h.target, NEXT, SYNC_DATE, h.root);
  assert.equal(result.saved, true);
  assert.deepEqual(await fsNative.readFile(h.target), NEXT);
  assert.deepEqual(await h.readBackup(), OLD);
  assert.equal(result.backupPath, path.join(h.backupRoot, 'report-before-overwrite.xlsx'));
  assert.deepEqual(tmpName(await h.files()), []);
  assert.deepEqual(pendingName(await h.files()), []);
});

test('03 staged same-size hash corruption fails closed and cleans temp', async t => {
  let stagedPath = '';
  const h = await makeHarness({ fsOverrides: {
    async readFile(filePath, options) {
      const value = await fsNative.readFile(filePath, options);
      if (String(filePath).endsWith('.tmp')) {
        stagedPath = String(filePath);
        const corrupt = Buffer.from(value);
        corrupt[corrupt.length - 1] ^= 0xff;
        return corrupt;
      }
      return value;
    }
  }}); t.after(h.cleanup);
  await h.seedOld();
  await assert.rejects(h.atomicOverwrite(h.target, NEXT, SYNC_DATE, h.root), { code: 'EXCEL_STAGE_VERIFY_FAILED' });
  assert.deepEqual(await fsNative.readFile(h.target), OLD);
  assert.deepEqual(await h.readBackup(), OLD);
  assert.deepEqual(tmpName(await h.files()), []);
  assert.deepEqual(pendingName(await h.files()), []);
  assert.ok(stagedPath.endsWith('.tmp'));
});

test('04 staged size mismatch fails closed and cleans temp', async t => {
  const h = await makeHarness({ fsOverrides: {
    async readFile(filePath, options) {
      const value = await fsNative.readFile(filePath, options);
      return String(filePath).endsWith('.tmp') ? Buffer.concat([value, Buffer.from([0x99])]) : value;
    }
  }}); t.after(h.cleanup);
  await h.seedOld();
  await assert.rejects(h.atomicOverwrite(h.target, NEXT, SYNC_DATE, h.root), { code: 'EXCEL_STAGE_VERIFY_FAILED' });
  assert.deepEqual(await fsNative.readFile(h.target), OLD);
  assert.deepEqual(await h.readBackup(), OLD);
  assert.deepEqual(tmpName(await h.files()), []);
  assert.deepEqual(pendingName(await h.files()), []);
});

test('05 temporary-file write failure retains target and backup and removes partial temp', async t => {
  const h = await makeHarness({ fsOverrides: {
    async open(filePath, flags) {
      const handle = await fsNative.open(filePath, flags);
      if (!String(filePath).endsWith('.tmp')) return handle;
      return {
        writeFile: async () => { throw Object.assign(new Error('injected write failure'), { code: 'ENOSPC' }); },
        sync: () => handle.sync(),
        close: () => handle.close()
      };
    }
  }}); t.after(h.cleanup);
  await h.seedOld();
  await assert.rejects(h.atomicOverwrite(h.target, NEXT, SYNC_DATE, h.root), { code: 'ENOSPC' });
  assert.deepEqual(await fsNative.readFile(h.target), OLD);
  assert.deepEqual(await h.readBackup(), OLD);
  assert.deepEqual(tmpName(await h.files()), []);
  assert.deepEqual(pendingName(await h.files()), []);
});

test('06 target modified before replace is rejected and external target bytes remain untouched', async t => {
  const h = await makeHarness(); t.after(h.cleanup);
  await h.seedOld();
  const external = Buffer.from('concurrent-external-update');
  await assert.rejects(
    h.atomicOverwrite(h.target, NEXT, SYNC_DATE, h.root, async () => {
      await fsNative.writeFile(h.target, external);
    }),
    { code: 'EXCEL_TARGET_CHANGED' }
  );
  assert.deepEqual(await fsNative.readFile(h.target), external);
  assert.deepEqual(await h.readBackup(), OLD);
  assert.deepEqual(tmpName(await h.files()), []);
  assert.deepEqual(pendingName(await h.files()), []);
});

test('07 retryable rename succeeds on second attempt without pending residue', async t => {
  let attempts = 0;
  let targetPath;
  const h = await makeHarness({ fsOverrides: {
    async rename(from, to, realRename) {
      if (to === targetPath && ++attempts === 1) {
        throw Object.assign(new Error('temporary lock'), { code: 'EBUSY' });
      }
      return realRename(from, to);
    }
  }}); t.after(h.cleanup);
  targetPath = h.target;
  await h.seedOld();
  await fsNative.writeFile(`${h.target}.pending.xlsx`, Buffer.from('stale-pending'));
  const result = await h.atomicOverwrite(h.target, NEXT, SYNC_DATE, h.root);
  assert.equal(result.saved, true);
  assert.deepEqual(await fsNative.readFile(h.target), NEXT);
  assert.deepEqual(await h.readBackup(), OLD);
  assert.equal(attempts, 2);
  assert.deepEqual(h.calls.waits, [1]);
  assert.deepEqual(tmpName(await h.files()), []);
  assert.deepEqual(pendingName(await h.files()), []);
});

test('08 retry exhaustion moves staged workbook to pending and preserves original', async t => {
  let targetPath;
  const h = await makeHarness({ fsOverrides: {
    async rename(from, to, realRename) {
      if (to === targetPath) throw Object.assign(new Error('still locked'), { code: 'EBUSY' });
      return realRename(from, to);
    }
  }}); t.after(h.cleanup);
  targetPath = h.target;
  await h.seedOld();
  const result = await h.atomicOverwrite(h.target, NEXT, SYNC_DATE, h.root);
  assert.equal(result.saved, false);
  assert.ok(result.pendingPath.startsWith(`${h.target}.`));
  assert.ok(result.pendingPath.endsWith('.pending.xlsx'));
  assert.deepEqual(await fsNative.readFile(h.target), OLD);
  assert.deepEqual(await fsNative.readFile(result.pendingPath), NEXT);
  assert.deepEqual(await h.readBackup(), OLD);
  assert.equal(h.calls.rename.filter(call => call.to === h.target).length, RETRY_COUNT);
  assert.equal(h.calls.rename.filter(call => call.to === result.pendingPath).length, 1);
  assert.deepEqual(h.calls.waits, [1, 2, 3]);
  assert.deepEqual(tmpName(await h.files()), []);
  assert.equal(pendingName(await h.files()).length, 1);
  assert.ok(pendingName(await h.files())[0].endsWith('.pending.xlsx'));
});

test('09 non-retryable replace and pending rename failure cleans temp and retains original', async t => {
  const h = await makeHarness({ fsOverrides: {
    async rename() { throw Object.assign(new Error('injected rename failure'), { code: 'EINVAL' }); }
  }}); t.after(h.cleanup);
  await h.seedOld();
  await assert.rejects(h.atomicOverwrite(h.target, NEXT, SYNC_DATE, h.root), { code: 'EINVAL' });
  assert.deepEqual(await fsNative.readFile(h.target), OLD);
  assert.deepEqual(await h.readBackup(), OLD);
  assert.equal(h.calls.rename.length, 2);
  assert.deepEqual(tmpName(await h.files()), []);
  assert.deepEqual(pendingName(await h.files()), []);
});

test('10 NAS lock guard failure never replaces or deletes the original workbook', async t => {
  const h = await makeHarness(); t.after(h.cleanup);
  await h.seedOld();
  await assert.rejects(
    h.atomicOverwrite(h.target, NEXT, SYNC_DATE, h.root, async () => {
      throw Object.assign(new Error('lock unavailable'), { code: 'NAS_LOCK_UNAVAILABLE' });
    }),
    { code: 'NAS_LOCK_UNAVAILABLE' }
  );
  assert.deepEqual(await fsNative.readFile(h.target), OLD);
  assert.deepEqual(await h.readBackup(), OLD);
  assert.deepEqual(tmpName(await h.files()), []);
  assert.deepEqual(pendingName(await h.files()), []);
  assert.equal(h.calls.rename.length, 0);
});


test('12 locked overwrite preserves an existing pending workbook and creates a separate pending copy', async t => {
  let targetPath;
  const h = await makeHarness({ fsOverrides: {
    async rename(from, to, realRename) {
      if (to === targetPath) throw Object.assign(new Error('still locked'), { code: 'EBUSY' });
      return realRename(from, to);
    }
  }}); t.after(h.cleanup);
  targetPath = h.target;
  await h.seedOld();
  const oldPendingPath = `${h.target}.pending.xlsx`;
  const oldPending = Buffer.from('previous-pending-workbook');
  await fsNative.writeFile(oldPendingPath, oldPending);

  const result = await h.atomicOverwrite(h.target, NEXT, SYNC_DATE, h.root);
  assert.equal(result.saved, false);
  assert.notEqual(result.pendingPath, oldPendingPath);
  assert.ok(result.pendingPath.startsWith(`${h.target}.`));
  assert.ok(result.pendingPath.endsWith('.pending.xlsx'));
  assert.deepEqual(await fsNative.readFile(h.target), OLD);
  assert.deepEqual(await fsNative.readFile(oldPendingPath), oldPending);
  assert.deepEqual(await fsNative.readFile(result.pendingPath), NEXT);
  assert.deepEqual(await h.readBackup(), OLD);
  assert.deepEqual(tmpName(await h.files()), []);
  assert.equal(pendingName(await h.files()).length, 2);
  assert.equal(h.calls.rename.filter(call => call.to === h.target).length, RETRY_COUNT);
  assert.equal(h.calls.rename.filter(call => call.to === result.pendingPath).length, 1);
  assert.deepEqual(h.calls.waits, [1, 2, 3]);
});

test('11 successful overwrite leaves only target and backup; pending/temp states match contract', async t => {
  const h = await makeHarness(); t.after(h.cleanup);
  await h.seedOld();
  const result = await h.atomicOverwrite(h.target, NEXT, SYNC_DATE, h.root);
  const files = await h.files();
  assert.equal(result.saved, true);
  assert.deepEqual(await fsNative.readFile(h.target), NEXT);
  assert.deepEqual(await h.readBackup(), OLD);
  assert.deepEqual(tmpName(files), []);
  assert.deepEqual(pendingName(files), []);
  assert.deepEqual(files.filter(name => name.endsWith('.xlsx')), ['report.xlsx']);
  assert.deepEqual(await h.backupFiles(), ['report-before-overwrite.xlsx']);
});
