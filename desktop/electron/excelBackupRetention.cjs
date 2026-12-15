"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

// The caller supplies its logger so this module remains independent of Electron.
function createExcelBackupRetention({ writeLog = async () => {} } = {}) {
function compareYearMonth(yearA, monthA, yearB, monthB) {
  return Number(`${yearA}${monthA}`) - Number(`${yearB}${monthB}`);
}

function resolveBackupFolderName({ relativePath, filePath }) {
  const parts = String(relativePath || '').split(path.sep);
  const folder = parts.length >= 2 ? parts[1] : '';
  if (/^(?:0?[1-9]|1[0-2])$/.test(folder)) {
    const base = path.basename(String(filePath || ''), path.extname(String(filePath || '')));
    const stable = base.replace(/(?:\s+THÁNG\s+|[_\s-]+)(?:0?[1-9]|1[0-2])[-_]\d{4}$/iu, '');
    return stable || 'Tong hop';
  }
  return folder || path.basename(String(filePath || ''), path.extname(String(filePath || ''))) || 'Tong hop';
}

function backupSeriesKey(fileName) {
  const value = path.basename(String(fileName || ''));
  const match = value.match(/_(\d{4}-\d{2}-\d{2})\.xlsx$/i);
  return match && backupDateFromName(value) ? value.slice(0, match.index) : value;
}

async function keepOnlyLastBackupInMonth(monthFolder) {
  let entries;
  try {
    entries = await fs.readdir(monthFolder, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw error;
  }

  const files = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.xlsx'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const byWorkbook = new Map();
  for (const fileName of files) {
    const key = backupSeriesKey(fileName);
    if (!byWorkbook.has(key)) byWorkbook.set(key, []);
    byWorkbook.get(key).push(fileName);
  }

  let removedCount = 0;
  const keptFiles = [];
  for (const workbookFiles of byWorkbook.values()) {
    if (!workbookFiles.length) continue;
    const keep = workbookFiles[workbookFiles.length - 1];
    keptFiles.push(keep);
    for (const fileName of workbookFiles.slice(0, -1)) {
      await fs.rm(path.join(monthFolder, fileName), { force: true });
      removedCount += 1;
    }
  }
  if (removedCount) await writeLog('INFO', 'EXCEL_BACKUP_MONTH_COMPACTED', {
    monthFolder,
    keptFiles,
    removedCount
  });
}


async function compactCompletedBackupMonths(processBackupRoot, currentYear, currentMonth) {
  let yearEntries;
  try {
    yearEntries = await fs.readdir(processBackupRoot, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw error;
  }

  for (const yearEntry of yearEntries) {
    if (!yearEntry.isDirectory() || !/^\d{4}$/.test(yearEntry.name)) continue;
    const yearFolder = path.join(processBackupRoot, yearEntry.name);
    const monthEntries = await fs.readdir(yearFolder, { withFileTypes: true }).catch(() => []);
    for (const monthEntry of monthEntries) {
      if (!monthEntry.isDirectory() || !/^\d{2}$/.test(monthEntry.name)) continue;
      if (compareYearMonth(yearEntry.name, monthEntry.name, currentYear, currentMonth) < 0) {
        await keepOnlyLastBackupInMonth(path.join(yearFolder, monthEntry.name));
      }
    }
  }
}


function backupDateFromName(fileName) {
  const match = String(fileName || '').match(/_(\d{4})-(\d{2})-(\d{2})\.xlsx$/i);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) || date.getFullYear() !== Number(match[1]) || date.getMonth() + 1 !== Number(match[2]) || date.getDate() !== Number(match[3]) ? null : date;
}

function backupDayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
function backupMonthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`;
}
function backupWeekKey(date) {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = (copy.getDay() + 6) % 7;
  copy.setDate(copy.getDate() - day);
  return backupDayKey(copy);
}

async function pruneExcelBackupRetention(processBackupRoot, policy = { daily: 14, weekly: 8, monthly: 12 }) {
  const files = [];
  const walk = async (folder) => {
    let entries = [];
    try { entries = await fs.readdir(folder, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        const date = backupDateFromName(entry.name);
        if (date) files.push({ full, name: entry.name, series: backupSeriesKey(entry.name), date });
      }
    }
  };
  await walk(processBackupRoot);

  const byWorkbook = new Map();
  for (const item of files) {
    if (!byWorkbook.has(item.series)) byWorkbook.set(item.series, []);
    byWorkbook.get(item.series).push(item);
  }

  const keep = new Set();
  const keepBy = (items, keyFn, limit) => {
    const safeLimit = Math.max(0, Number(limit) || 0);
    if (!safeLimit) return;
    const seen = new Set();
    for (const item of items) {
      if (seen.size >= safeLimit) break;
      const key = keyFn(item.date);
      if (seen.has(key)) continue;
      seen.add(key);
      keep.add(item.full);
    }
  };

  for (const workbookFiles of byWorkbook.values()) {
    workbookFiles.sort((a, b) => b.date - a.date || b.name.localeCompare(a.name));
    keepBy(workbookFiles, backupDayKey, policy.daily);
    keepBy(workbookFiles, backupWeekKey, policy.weekly);
    keepBy(workbookFiles, backupMonthKey, policy.monthly);
  }

  let removed = 0;
  for (const item of files) {
    if (keep.has(item.full)) continue;
    await fs.rm(item.full, { force: true });
    removed += 1;
  }
  if (removed) await writeLog('INFO', 'EXCEL_BACKUP_RETENTION_PRUNED', { processBackupRoot, removed, policy });
}


  return { compactCompletedBackupMonths, pruneExcelBackupRetention, resolveBackupFolderName };
}

module.exports = { createExcelBackupRetention };
