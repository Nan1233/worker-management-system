const fs = require('node:fs/promises');
const path = require('node:path');
const { findExistingProcessReportFile } = require('./existingProcessWorkbook.cjs');
const {
  getProcessMonthTarget,
  normalizeProcessFolder,
  processReportFileName,
} = require('./excelDualLayout.cjs');

const { NAS_EXPORT_ROOT, LOCAL_FALLBACK_EXPORT_ROOT, resolveExportRoot } = require('./excelExportRoot.cjs');

const { getGiaCongSampleFolder, mirrorGiaCongWorkbooks, scheduleGiaCongSampleMirrorScan } = require('./giaCongWorkbookMirror.cjs');

function getDateParts(dateValue = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const [year, month, day] = formatter.format(dateValue).split('-');
  return { year, month, day, date: `${year}-${month}-${day}` };
}

function assertDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('Ngày đồng bộ Excel không hợp lệ.');
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error('Ngày đồng bộ Excel không tồn tại.');
  }
}

function safeFolderName(value, fallback = 'Cong doan') {
  const candidate = String(value || fallback)
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
  // Windows device names are reserved even when followed by a file extension.
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(candidate)) return `_${candidate}`;
  return candidate || fallback;
}

function safeFileName(value, fallback) {
  const candidate = safeFolderName(value, fallback);
  return candidate.toLowerCase().endsWith('.xlsx') ? candidate : `${candidate}.xlsx`;
}

function getExportRoot() {
  const configured = String(process.env.KTC_EXPORT_ROOT || '').trim();
  const root = resolveExportRoot(configured);

  // The Gia công A+B mirror into the separate monthly-report folder is disabled:
  // the monthly worker report is now a single workbook written to the export
  // root, so the copy in "1. Báo cáo sản xuất\\<year>\\NN. Tháng MM-YYYY" was
  // redundant. Set KTC_GIA_CONG_SAMPLE_MIRROR=1 to turn it back on.
  if (String(process.env.KTC_GIA_CONG_SAMPLE_MIRROR || '') === '1') scheduleGiaCongSampleMirrorScan(root);
  return root;
}

async function getProcessExportPath(date, processInfo, serverFileName) {
  assertDate(date);
  const [year, month] = date.split('-');
  const root = getExportRoot();
  const processFolder = normalizeProcessFolder({
    processCode: processInfo.processCode,
    processName: processInfo.processName
  });
  const folder = path.join(root, year, processFolder);
  await fs.mkdir(folder, { recursive: true });

  const existingFileName = await findExistingProcessReportFile(folder, processInfo, month, year);
  const canonicalName = processReportFileName({
    processCode: processInfo.processCode,
    processName: processInfo.processName,
    month,
    year
  });

  return getProcessMonthTarget({
    root,
    date,
    processCode: processInfo.processCode,
    processName: processInfo.processName,
    fileName: existingFileName || canonicalName || serverFileName
  });
}

async function cleanupMisplacedCompanyFiles(root, date, writeLog = async () => {}) {
  assertDate(date);
  const [year, month] = date.split('-');
  const monthFolder = path.join(root, year, month);
  const processFolders = ['Gia công', 'Mài - Đo', 'Mài', 'Đo', 'Kiểm 1', 'Kiểm 2', 'Ép', 'Cán', 'Xử lý bavia'];

  for (const processFolder of processFolders) {
    const folder = path.join(root, year, processFolder);
    let entries = [];
    try {
      entries = await fs.readdir(folder, { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const lower = entry.name.toLowerCase();
      if (!lower.startsWith('a+b') || !lower.endsWith('.xlsx')) continue;
      const misplacedPath = path.join(folder, entry.name);
      const correctPath = path.join(monthFolder, entry.name);
      try {
        const [sourceBefore, targetBefore] = await Promise.all([fs.lstat(misplacedPath), fs.lstat(correctPath)]);
        if (!sourceBefore.isFile() || !targetBefore.isFile() || sourceBefore.size !== targetBefore.size) {
          await writeLog('WARN', 'MISPLACED_AB_KEPT_DIFFERENT_CONTENT', { misplacedPath, correctPath });
          continue;
        }
        const [sourceBytes, targetBytes] = await Promise.all([fs.readFile(misplacedPath), fs.readFile(correctPath)]);
        const [sourceAfter, targetAfter] = await Promise.all([fs.lstat(misplacedPath), fs.lstat(correctPath)]);
        const unchanged = (before, after) => after.isFile() && before.size === after.size && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs && before.ino === after.ino && before.dev === after.dev;
        if (!sourceBytes.equals(targetBytes) || !unchanged(sourceBefore, sourceAfter) || !unchanged(targetBefore, targetAfter)) {
          await writeLog('WARN', 'MISPLACED_AB_KEPT_DIFFERENT_CONTENT', { misplacedPath, correctPath });
          continue;
        }
        await fs.rm(misplacedPath, { force: true });
        await writeLog('INFO', 'MISPLACED_AB_REMOVED', { misplacedPath, correctPath });
      } catch {
        await writeLog('WARN', 'MISPLACED_AB_KEPT_NO_MONTH_COPY', { misplacedPath, correctPath });
      }
    }
  }
}

module.exports = {
  NAS_EXPORT_ROOT,
  LOCAL_FALLBACK_EXPORT_ROOT,
  getDateParts,
  assertDate,
  safeFolderName,
  safeFileName,
  getExportRoot,
  getProcessExportPath,
  cleanupMisplacedCompanyFiles,
  getGiaCongSampleFolder,
  mirrorGiaCongWorkbooks,
  scheduleGiaCongSampleMirrorScan,
};
