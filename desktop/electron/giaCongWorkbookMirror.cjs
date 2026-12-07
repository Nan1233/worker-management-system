const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

// Gia công keeps the existing export untouched and is additionally mirrored to
// the monthly production-report folder using the approved workbook template.
const GIA_CONG_SAMPLE_ROOT = String(process.env.KTC_GIA_CONG_SAMPLE_ROOT || '').trim()
  || '\\\\KTCNAS\\Public\\3. SẢN XUẤT-製造\\3. SX2  製造2\\4. Báo cáo tháng, Báo cáo KPI, Báo cáo chi phí+ mục tiêu trọng điểm\\1. Báo cáo sản xuất';
const GIA_CONG_SAMPLE_MONTH_PREFIX = String(process.env.KTC_GIA_CONG_SAMPLE_MONTH_PREFIX || '12.').trim() || '12.';
const GIA_CONG_SAMPLE_FILE_RE = /^A\+B GIA CÔNG THÁNG (0[1-9]|1[0-2])-(\d{4})\.xlsx$/i;
const GIA_CONG_PROCESS_FILE_RE = /^04_CAT_LONG_(0[1-9]|1[0-2])-(\d{4})\.xlsx$/i;

let giaCongMirrorRunning = false;
let giaCongMirrorTimer = null;

function getGiaCongSampleFolder(year, month) {
  return path.join(GIA_CONG_SAMPLE_ROOT, year, `${GIA_CONG_SAMPLE_MONTH_PREFIX} Tháng ${month}-${year}`);
}

async function mirrorGiaCongWorkbooks(root) {
  if (giaCongMirrorRunning) return { status: 'busy', copied: [], failed: [] };
  const copied = [];
  const failed = [];
  giaCongMirrorRunning = true;
  try {
    const readFolder = async (folder, optional = false) => {
      try {
        return await fs.readdir(folder, { withFileTypes: true });
      } catch (error) {
        if (!(optional && error.code === 'ENOENT')) {
          failed.push({ folder, code: error.code || 'UNKNOWN', message: error.message });
        }
        return [];
      }
    };
    const years = await readFolder(root);
    for (const yearEntry of years) {
      if (!yearEntry.isDirectory() || !/^\d{4}$/.test(yearEntry.name)) continue;
      const year = yearEntry.name;
      const yearFolder = path.join(root, year);
      const candidateFolders = [path.join(yearFolder, 'Gia công')];
      const yearEntries = await readFolder(yearFolder);
      for (const entry of yearEntries) {
        if (!entry.isDirectory() || !/^\d{2}$/.test(entry.name)) continue;
        const monthFolder = path.join(yearFolder, entry.name);
        candidateFolders.push(monthFolder, path.join(monthFolder, 'Gia công'));
      }

      const seen = new Set();
      for (const folder of candidateFolders) {
        // The filename contract admits at most twelve distinct months per year.
        if (seen.size === 12) break;
        const entries = await readFolder(folder, true);
        for (const entry of entries) {
          if (!entry.isFile()) continue;

          const sampleMatch = entry.name.match(GIA_CONG_SAMPLE_FILE_RE);
          const processMatch = entry.name.match(GIA_CONG_PROCESS_FILE_RE);
          if (!sampleMatch && !processMatch) continue;

          const month = sampleMatch?.[1] || processMatch?.[1];
          const sourceYear = sampleMatch?.[2] || processMatch?.[2];
          if (sourceYear !== year) continue;

          const targetName = `A+B GIA CÔNG THÁNG ${month}-${year}.xlsx`;
          const seenKey = `${month}-${year}`;
          if (seen.has(seenKey)) continue;

          const targetFolder = getGiaCongSampleFolder(year, month);
          const targetPath = path.join(targetFolder, targetName);
          const sourcePath = path.join(folder, entry.name);
          let lastError;
          for (let attempt = 0; attempt < 3; attempt++) {
            const temporaryPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
            try {
              await fs.mkdir(targetFolder, { recursive: true });
              const before = await fs.stat(sourcePath);
              await fs.copyFile(sourcePath, temporaryPath);
              const [after, staged] = await Promise.all([fs.stat(sourcePath), fs.stat(temporaryPath)]);
              if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || staged.size !== before.size || staged.size === 0) {
                throw Object.assign(new Error('Workbook changed during copy or is empty'), { code: 'EAGAIN' });
              }
              await fs.rename(temporaryPath, targetPath);
              seen.add(seenKey);
              copied.push({ month, year, targetPath });
              lastError = null;
              break;
            } catch (error) {
              lastError = error;
              await fs.rm(temporaryPath, { force: true }).catch(() => {});
              if (attempt < 2 && ['EBUSY', 'EPERM', 'EACCES', 'EAGAIN', 'EIO', 'ENOENT', 'ETIMEDOUT', 'ENETUNREACH', 'ECONNRESET'].includes(error.code)) {
                await delay(500 * (2 ** attempt));
              } else break;
            }
          }
          if (lastError) failed.push({ month, year, targetPath, code: lastError.code || 'UNKNOWN', message: lastError.message });
        }
      }
    }
    return { status: failed.length ? (copied.length ? 'partial' : 'failed') : 'success', copied, failed };
  } finally {
    giaCongMirrorRunning = false;
  }
}

function scheduleGiaCongSampleMirrorScan(root) {
  if (giaCongMirrorTimer) return;
  giaCongMirrorTimer = setTimeout(() => {
    giaCongMirrorTimer = null;
    void mirrorGiaCongWorkbooks(root).then(result => {
      if (result.failed.length) console.warn('[GiaCong mirror] incomplete', result.failed);
    }).catch(error => console.warn('[GiaCong mirror] scan failed', error.message));
  }, 5000);
  giaCongMirrorTimer.unref?.();
}

module.exports = { getGiaCongSampleFolder, mirrorGiaCongWorkbooks, scheduleGiaCongSampleMirrorScan };
