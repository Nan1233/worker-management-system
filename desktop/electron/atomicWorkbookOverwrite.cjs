'use strict';

const { sha256Buffer, verifyStagedWorkbook } = require('./workbookBufferIntegrity.cjs');

function createAtomicOverwrite(dependencies) {
  const {
    fs, path, processId, randomUUID, readExcelChanges, excelDbSyncState,
    createHash, hasImportReceipt, backupExistingExcel, importReceiptPath,
    writeLog, normalizeError, wait, retryCount, retryDelayMs
  } = dependencies;

  async function removePendingWorkbooks(filePath) {
    const directory = path.dirname(filePath);
    const prefix = `${path.basename(filePath)}.`;
    let entries = [];
    try { entries = await fs.readdir(directory, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.startsWith(prefix) && entry.name.endsWith('.pending.xlsx')) {
        await fs.rm(path.join(directory, entry.name), { force: true }).catch(() => {});
      }
    }
  }

  return async function atomicOverwrite(filePath, buffer, syncDate, exportRoot, beforeReplace = async () => {}) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) {
      throw Object.assign(new Error('Workbook buffer is empty or not an XLSX ZIP archive'), { code: 'INVALID_XLSX_BUFFER' });
    }
    const expectedHash = sha256Buffer(buffer);
    const temporaryPath = `${filePath}.${processId}.${randomUUID()}.tmp`;
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    // Inspect the existing managed workbook without mutating its helper sheets.
    // A fully applied import in this session may be rebuilt only if its mtime
    // still matches the imported file.
    let existingStat;
    try { existingStat = await fs.stat(filePath); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (existingStat) {
      const parsed = await readExcelChanges(filePath, { readOnly: true });
      const after = await fs.stat(filePath);
      if (after.mtimeMs !== existingStat.mtimeMs || after.size !== existingStat.size) {
        throw Object.assign(new Error('Excel đang thay đổi, hãy thử lại.'), { code: 'EXCEL_CHANGED_DURING_CHECK' });
      }
      const applied = excelDbSyncState.get(filePath);
      const existingHash = parsed.managed && parsed.changes.length ? createHash('sha256').update(await fs.readFile(filePath)).digest('hex') : null;
      if (existingHash && applied?.appliedHash !== existingHash && !(await hasImportReceipt(filePath, existingHash))) {
        throw Object.assign(new Error('Excel còn chỉnh sửa chưa nhập TiDB. Hãy xử lý trước khi cập nhật.'), { code: 'EXCEL_UNIMPORTED_CHANGES' });
      }
    }
    async function assertTargetUnchanged() {
      let current;
      try { current = await fs.stat(filePath); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (Boolean(current) !== Boolean(existingStat) ||
          (current && (current.mtimeMs !== existingStat.mtimeMs || current.size !== existingStat.size ||
            current.ctimeMs !== existingStat.ctimeMs))) {
        throw Object.assign(new Error('Workbook đã thay đổi sau khi kiểm tra. Hãy đồng bộ lại.'), { code: 'EXCEL_TARGET_CHANGED' });
      }
    }
    const backupPath = await backupExistingExcel(filePath, syncDate, exportRoot);
    try {
      const handle = await fs.open(temporaryPath, 'wx');
      try {
        await handle.writeFile(buffer);
        await handle.sync();
      } finally {
        await handle.close();
      }
      const staged = await fs.readFile(temporaryPath);
      if (!verifyStagedWorkbook(staged, buffer.length, expectedHash)) {
        throw Object.assign(new Error('Workbook tạm không khớp dữ liệu xuất. Giữ nguyên file Excel hiện tại.'), { code: 'EXCEL_STAGE_VERIFY_FAILED' });
      }
    } catch (error) {
      await fs.rm(temporaryPath, { force: true }).catch(() => {});
      throw error;
    }
  
    let lastError;
    for (let attempt = 1; attempt <= retryCount; attempt += 1) {
      try {
        // Rename within the same directory is an atomic replacement when the
        // target is unlocked. NEVER delete the old workbook first: if rename
        // subsequently fails, the user must retain their last good report.
        await beforeReplace();
        await assertTargetUnchanged();
        await fs.rename(temporaryPath, filePath);
        excelDbSyncState.delete(filePath);
        await fs.rm(importReceiptPath(filePath), { force: true }).catch(error => writeLog('WARN', 'EXCEL_IMPORT_RECEIPT_REMOVE_FAILED', { filePath, ...normalizeError(error) }));
        // Pending chỉ là bản chờ khi file đang khóa. Khi lần đồng bộ mới đã ghi
        // thành công từ dữ liệu DB mới nhất, xóa pending cũ để tránh áp dụng dữ liệu cũ.
        await removePendingWorkbooks(filePath);
        return { saved: true, pendingPath: null, backupPath };
      } catch (error) {
        lastError = error;
        if (['EXCEL_TARGET_CHANGED', 'NAS_LOCK_UNAVAILABLE'].includes(error.code)) {
          await fs.rm(temporaryPath, { force: true }).catch(() => {});
          throw error;
        }
        if (!['EPERM', 'EACCES', 'EBUSY', 'EAGAIN', 'EIO', 'ETIMEDOUT', 'ENETUNREACH', 'ECONNRESET'].includes(error.code) || attempt === retryCount) break;
        await wait(retryDelayMs * attempt);
      }
    }
  
    // A unique suffix prevents this retry's pending workbook from replacing an older one.
    // The suffix remains .pending.xlsx so existing discovery/ignore rules still apply.
    const pendingPath = `${filePath}.${processId}.${randomUUID()}.pending.xlsx`;
    try {
      await beforeReplace();
      await assertTargetUnchanged();
      // Preserve the previous pending workbook if replacement fails.
      await fs.rename(temporaryPath, pendingPath);
    } catch (error) {
      await fs.rm(temporaryPath, { force: true }).catch(() => {});
      throw error;
    }
  
    // Do not close/reopen a workbook automatically after a failed replacement.
    // Its contents may have changed while the OS lock was held. A fresh export
    // must inspect it again before attempting replacement.
    const reloadResult = { reloaded: false, reason: 'fresh-rebuild-required' };
    if (reloadResult.reloaded) {
      await writeLog('INFO', 'OPEN_EXCEL_RELOADED', { filePath, backupPath });
      return { saved: true, pendingPath: null, backupPath, reloadedOpenWorkbook: true };
    }
  
    await writeLog('WARN', 'FILE_LOCKED_PENDING_CREATED', {
      filePath,
      pendingPath,
      code: lastError?.code,
      errorMessage: lastError?.message,
      reason: reloadResult.reason,
      excelWorkbookStillOpen: reloadResult.reason === 'unsaved-changes',
      hint: reloadResult.reason === 'unsaved-changes'
        ? 'Excel still reports this workbook as open with unsaved changes. Save and close it in every Excel instance; also check WPS.'
        : 'Target is still locked or inaccessible. Close Excel/WPS, check file permissions and syncing software, then retry.'
    });
    return {
      saved: false,
      pendingPath,
      backupPath,
      waitingForExcelSave: reloadResult.reason === 'unsaved-changes'
    };
  }
  
}

module.exports = { createAtomicOverwrite };
