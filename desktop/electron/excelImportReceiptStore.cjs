'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { normalizeError } = require('./desktopLog.cjs');

function createExcelImportReceiptStore({ apiBaseUrl, getUserDataPath, writeLog }) {
  // One receipt per exact path and workbook hash. No credentials or report data.
  function importReceiptPath(filePath) {
    const key = createHash('sha256').update(JSON.stringify([apiBaseUrl, path.resolve(filePath)])).digest('hex');
    return path.join(getUserDataPath(), 'excel-import-receipts', key + '.json');
  }
  async function hasImportReceipt(filePath, hash) {
    try {
      const receipt = JSON.parse(await fs.readFile(importReceiptPath(filePath), 'utf8'));
      return receipt.hash === hash && receipt.version === 1;
    } catch (error) {
      if (error.code !== 'ENOENT') await writeLog('WARN', 'EXCEL_IMPORT_RECEIPT_READ_FAILED', { filePath, ...normalizeError(error) });
      return false;
    }
  }
  async function saveImportReceipt(filePath, hash) {
    const target = importReceiptPath(filePath);
    const temp = target + '.' + randomUUID() + '.tmp';
    try {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(temp, JSON.stringify({ version: 1, hash, appliedAt: new Date().toISOString() }), { flag: 'wx' });
      await fs.rename(temp, target);
    } catch (error) {
      await fs.rm(temp, { force: true }).catch(() => {});
      await writeLog('WARN', 'EXCEL_IMPORT_RECEIPT_WRITE_FAILED', { filePath, ...normalizeError(error) });
    }
  }
  return { importReceiptPath, hasImportReceipt, saveImportReceipt };
}

module.exports = { createExcelImportReceiptStore };
