'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

function createExcelRetryJournal({ apiBaseUrl: API_BASE_URL, getExportRoot, nasExportRoot: NAS_EXPORT_ROOT, getUserDataPath }) {
  // Persist only month identifiers, never workbook bytes or credentials.
  function getRetryMonthsPath() {
    const scope = createHash('sha256').update(JSON.stringify([API_BASE_URL, path.resolve(getExportRoot()), NAS_EXPORT_ROOT])).digest('hex');
    return path.join(getUserDataPath(), 'excel-retry-months-' + scope + '.json');
  }
  async function readRetryMonths(retryMonthsPath = getRetryMonthsPath()) {
    try {
      const value = JSON.parse(await fs.readFile(retryMonthsPath, 'utf8'));
      if (!Array.isArray(value)) throw new Error('Invalid retry month journal');
      return value.filter(month => typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month));
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }
  const pendingWrites = new Map();
  async function recordRetryMonth(date, pending) {
    const journalPath = getRetryMonthsPath();
    const previous = pendingWrites.get(journalPath) || Promise.resolve();
    const current = previous.catch(() => {}).then(() => updateRetryMonth(date, pending, journalPath));
    pendingWrites.set(journalPath, current);
    try { await current; } finally { if (pendingWrites.get(journalPath) === current) pendingWrites.delete(journalPath); }
  }
  async function updateRetryMonth(date, pending, retryMonthsPath) {
    const month = date.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Invalid retry month');
    const months = new Set(await readRetryMonths(retryMonthsPath));
    if (pending) months.add(month); else months.delete(month);
    await fs.mkdir(path.dirname(retryMonthsPath), { recursive: true });
    const temp = retryMonthsPath + '.' + randomUUID() + '.tmp';
    try {
      const handle = await fs.open(temp, 'wx');
      try { await handle.writeFile(JSON.stringify([...months].sort())); await handle.sync(); }
      finally { await handle.close(); }
      await fs.rename(temp, retryMonthsPath);
    } finally {
      await fs.rm(temp, { force: true }).catch(() => {});
    }
  }
  return { getRetryMonthsPath, readRetryMonths, recordRetryMonth };
}

module.exports = { createExcelRetryJournal };
