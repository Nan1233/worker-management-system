const { app, BrowserWindow, ipcMain, shell, session, powerMonitor, dialog } = require('electron');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID, createHash } = require('node:crypto');
// Load the legacy company workbook builder only when its export path is used.
const buildProcessExcelLocal = (...args) => require('./companyExcelLocal.cjs').buildProcessExcelLocal(...args);
const { createDesktopLogger, normalizeError } = require('./desktopLog.cjs');
const { createDesktopHttpTransport, parseDownloadFileName } = require('./desktopHttpTransport.cjs');
const { normalizeAccessToken, isUsableAccessToken } = require('./authToken.cjs');
// Load ExcelJS and workbook templates only when an export actually needs them.
const getProcessSheets = () => require('./monthlyWorkbookLocal.cjs').PROCESS_SHEETS;
const buildSplitMonthlyWorkbooksLocal = options => process.env.KTC_EXCEL_WORKER === 'true'
  ? require('./excelExportWorker.cjs').buildInWorker(options)
  : require('./excelExportContractPatch.v6.cjs').buildWorkerSplit(options);
const { getDesktopDataRoot, getDocumentsRoot } = require('./platformPaths.cjs');
const readExcelChanges = (...args) => require('./excelDbSync.cjs').readExcelChanges(...args);
const { createExcelBackupRetention } = require('./excelBackupRetention.cjs');
const { createExcelRetryJournal } = require('./excelRetryJournal.cjs');
const {
  isTrustedRendererNavigation,
  isTrustedIpcSender,
  assertTrustedIpcSender,
  isSafeExternalUrl,
  isRetrySafeMethod,
  assertImportFileSize,
  ReportImportPreviewGuard,
} = require('./securityPolicy.cjs');
const {
  NAS_EXPORT_ROOT,
  LOCAL_FALLBACK_EXPORT_ROOT,
  getDateParts,
  assertDate,
  safeFolderName,
  safeFileName,
  getExportRoot,
  getProcessExportPath,
} = require('./excelPaths.cjs');


const API_BASE_URL = String(
  process.env.KTC_API_URL || require('./deploymentProfile.cjs').resolveDesktopDeploymentProfile().apiUrl
).trim().replace(/\/+$/, '');
const acceptance = require('./task18Acceptance.cjs').getAcceptance();
const parsedApiBase = new URL(API_BASE_URL);
if (acceptance) acceptance.assertUrl(API_BASE_URL+'/health');
if ((!acceptance && parsedApiBase.protocol !== 'https:') || parsedApiBase.username || parsedApiBase.password || parsedApiBase.pathname !== '/api' || parsedApiBase.search || parsedApiBase.hash) {
  throw new Error('KTC_API_URL must be the full API base URL ending in /api');
}
function boundedInterval(value, fallback, min) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(2147483647, Math.max(min, Math.trunc(parsed))) : fallback;
}
const SYNC_INTERVAL_MS = boundedInterval(process.env.KTC_SYNC_INTERVAL_MS, 300_000, 300_000);
const AUTO_EXCEL_SYNC_ENABLED = !acceptance && String(process.env.KTC_AUTO_EXCEL_SYNC || '').trim().toLowerCase() === 'true';
const REQUEST_TIMEOUT_MS = boundedInterval(process.env.KTC_REQUEST_TIMEOUT_MS, 120_000, 30_000);
const RETRY_DELAY_MS = 1200;
const RETRY_COUNT = 4;

let mainWindow = null;
let syncTimer = null;
let currentToken = '';
const snapshotCacheEnabled = process.env.KTC_EXCEL_SNAPSHOT_CACHE === 'true';
const { snapshotKey, createSnapshotCache } = require('./excelSnapshotCache.cjs');
const excelSnapshotCache = createSnapshotCache();
let syncRunning = false;
let manualSyncTail = Promise.resolve();
let queuedManualSyncCount = 0;
let quitting = false;
let tokenDiscoveryTimer = null;
let lastApprovedMutationAt = 0;
let lastSuccessfulSyncAt = 0;
let lastRetryMonth = '';
let retryTurn = true;
let automaticSyncRunning = false;
let excelDbSyncTimer = null;
let excelDbSyncRunning = false;
const excelDbSyncState = new Map();
const reportImportPreviewGuard = new ReportImportPreviewGuard(acceptance?.runtimeTest ? {now:acceptance.previewNow} : {});
let reportImportSnapshot = null;
let monthlyImportSnapshot = null;

const appDataRoot = getDesktopDataRoot();
app.setPath('userData', path.join(appDataRoot, 'UserData'));
app.setPath('cache', path.join(appDataRoot, 'Cache'));
app.commandLine.appendSwitch('disk-cache-dir', path.join(appDataRoot, 'Cache'));
app.commandLine.appendSwitch('gpu-cache-dir', path.join(appDataRoot, 'GPUCache'));

const writeLog = createDesktopLogger(() => app.getPath('userData'));
const { importReceiptPath, hasImportReceipt, saveImportReceipt } = require('./excelImportReceiptStore.cjs').createExcelImportReceiptStore({
  apiBaseUrl: API_BASE_URL,
  getUserDataPath: () => app.getPath('userData'),
  writeLog,
});

// Production desktop must have only one active instance. Multiple instances can
// race on the same Excel files and local cache folders.
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    void writeLog('INFO', 'SECOND_INSTANCE_BLOCKED');
  });
}

process.on('uncaughtException', (error) => void writeLog('ERROR', 'UNCAUGHT_EXCEPTION', normalizeError(error)));
process.on('unhandledRejection', (error) => void writeLog('ERROR', 'UNHANDLED_REJECTION', normalizeError(error)));

const { fetchWithTimeout, readApiError } = createDesktopHttpTransport({
  apiBaseUrl: API_BASE_URL,
  requestTimeoutMs: REQUEST_TIMEOUT_MS
});

async function fetchCompanyData(date, processCodes = null, fresh = false) {
  const url = `${API_BASE_URL}/reports/export-excel/company-data?date=${encodeURIComponent(date)}${processCodes ? '&process_codes=' + encodeURIComponent(processCodes.join(',')) : ''}${fresh ? '&fresh=1' : ''}`;
  const response = await authenticatedFetch(url, { method: 'GET' });
  if (response.status === 401 || response.status === 403) {
    throw new Error('Phiên đăng nhập đã hết hạn hoặc không có quyền xuất Excel.');
  }
  if (!response.ok) {
    const apiError = await response.clone().json().catch(() => null);
    const message = await readApiError(response);
    const error = new Error(`Backend xuất Excel lỗi: ${message}`);
    error.apiCode = apiError?.code;
    error.code = `COMPANY_DATA_HTTP_${response.status}`;
    throw error;
  }
  const payload = await response.json();
  if (!payload?.success || !payload?.data?.processes) {
    const error = new Error('Backend không trả dữ liệu Excel tháng hợp lệ.');
    error.code = 'COMPANY_DATA_INVALID_PAYLOAD';
    throw error;
  }
  if (processCodes && (payload.data.partialProcessData !== true || !Array.isArray(payload.data.selectedProcessCodes) || [...payload.data.selectedProcessCodes].sort().join(',') !== [...processCodes].sort().join(',') || Object.keys(payload.data.processes).sort().join(',') !== [...processCodes].sort().join(','))) {
    throw new Error('Backend trả sai phạm vi công đoạn Excel. Không ghi workbook.');
  }
  if (!processCodes && payload.data.partialProcessData === true) throw new Error('Không thể dùng dữ liệu một phần để xuất toàn bộ Excel.');
  return payload.data;
}

function normalizeProcessInfo(row) {
  return {
    ...row,
    id: Number(row?.id ?? row?.processId ?? row?.process_id),
    processCode: row?.processCode ?? row?.process_code ?? row?.code ?? '',
    processName: row?.processName ?? row?.process_name ?? row?.name ?? row?.title ?? ''
  };
}

async function downloadProcessExcel(token, date, rawProcessInfo, attempt = 1) {
  const processInfo = normalizeProcessInfo(rawProcessInfo);
  if (!Number.isFinite(processInfo.id) || processInfo.id <= 0) {
    throw new Error(`Thiếu processId hợp lệ cho công đoạn ${processInfo.processName || processInfo.processCode || 'không xác định'}.`);
  }

  const response = await fetchWithTimeout(`${API_BASE_URL}/reports/export-excel/process`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/json'
    },
    body: JSON.stringify({ date, processId: Number(processInfo.id) })
  });

  if (response.status === 401 || response.status === 403) {
    throw new Error('Phiên đăng nhập đã hết hạn hoặc không có quyền xuất Excel.');
  }

  if (!response.ok) {
    const retryable = [429, 502, 503, 504].includes(response.status);
    const message = await readApiError(response);
    if (retryable && attempt < 4) {
      const retryAfter = Number(response.headers.get('retry-after'));
      const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : Math.min(15000, 3000 * attempt);
      await writeLog('WARN', 'PROCESS_EXCEL_RETRY', {
        processId: processInfo.id,
        processCode: processInfo.processCode,
        attempt,
        status: response.status,
        delayMs,
        message
      });
      await wait(delayMs);
      return downloadProcessExcel(token, date, processInfo, attempt + 1);
    }
    throw new Error(message);
  }

  const contentType = response.headers.get('content-type') || '';
  const buffer = Buffer.from(await response.arrayBuffer());
  const isZip = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  if (!contentType.includes('spreadsheetml') || !isZip) {
    throw new Error(`Backend không trả file Excel hợp lệ cho công đoạn ${processInfo.processName || processInfo.id}.`);
  }

  const [year, month] = date.split('-');
  const fallback = `Bao-cao-${safeFolderName(processInfo.processCode || processInfo.processName)}-${month}-${year}.xlsx`;
  const fileName = parseDownloadFileName(response, fallback);
  const { folder, filePath } = await getProcessExportPath(date, processInfo, fileName);
  return { buffer, folder, filePath, fileName: path.basename(filePath), serverFileName: fileName };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const { compactCompletedBackupMonths, pruneExcelBackupRetention, resolveBackupFolderName } = createExcelBackupRetention({ writeLog });

async function backupExistingExcel(filePath, syncDate, exportRoot) {
  let sourceFound = false;
  try {
    const stat = await fs.stat(filePath);
    sourceFound = true;
    if (!stat.isFile()) return null;

    assertDate(syncDate);
    const [year, month] = syncDate.split('-');
    const relative = path.relative(exportRoot || getExportRoot(), filePath);
    const processName = safeFolderName(resolveBackupFolderName({ relativePath: relative, filePath }));
    const processBackupRoot = path.join(
      getDocumentsRoot(),
      'KTC',
      'Backup',
      'Excel',
      processName
    );
    const monthFolder = path.join(processBackupRoot, year, month);
    const backupPath = path.join(
      monthFolder,
      `${path.basename(filePath, '.xlsx')}_${syncDate}.xlsx`
    );

    await fs.mkdir(monthFolder, { recursive: true });

    try {
      const stagedPath = `${backupPath}.${randomUUID()}.tmp`;
      try {
        await fs.copyFile(filePath, stagedPath, fsSync.constants.COPYFILE_EXCL);
        const [source, staged] = await Promise.all([fs.readFile(filePath), fs.readFile(stagedPath)]);
        if (source.length !== stat.size || !source.equals(staged) || staged.length === 0) {
          throw new Error('Excel backup verification failed');
        }
        await fs.copyFile(stagedPath, backupPath, fsSync.constants.COPYFILE_EXCL);
      } finally {
        await fs.rm(stagedPath, { force: true }).catch(() => {});
      }
      await writeLog('INFO', 'EXCEL_DAILY_BACKUP_CREATED', { filePath, backupPath, syncDate });
      await pruneExcelBackupRetention(processBackupRoot);
      return backupPath;
    } catch (error) {
      if (error?.code === 'EEXIST') {
        await writeLog('INFO', 'EXCEL_DAILY_BACKUP_ALREADY_EXISTS', { filePath, backupPath, syncDate });
        await pruneExcelBackupRetention(processBackupRoot);
        return backupPath;
      }
      throw error;
    }
  } catch (error) {
    if (error?.code === 'ENOENT' && !sourceFound) return null;
    await writeLog('ERROR', 'EXCEL_BACKUP_FAILED', { filePath, syncDate, ...normalizeError(error) });
    throw new Error(`Không thể sao lưu file Excel trước khi cập nhật: ${error.message}`);
  }
}





async function backupIncompatibleExcel(filePath, syncDate, exportRoot, {
  backupCategory = 'layout-incompatible',
  backupEvent = 'EXCEL_LEGACY_LAYOUT_BACKUP_CREATED',
  failureEvent = 'EXCEL_LEGACY_LAYOUT_BACKUP_FAILED'
} = {}) {
  assertDate(syncDate);
  const [year, month] = syncDate.split('-');
  const relative = path.relative(exportRoot || getExportRoot(), filePath);
  const processName = safeFolderName(resolveBackupFolderName({ relativePath: relative, filePath }));
  const backupRoot = path.join(
    getDocumentsRoot(), 'KTC', 'Backup', 'Excel', processName, backupCategory, year, month
  );
  await fs.mkdir(backupRoot, { recursive: true });

  const suffix = String(Date.now()) + '_' + randomUUID();
  const backupPath = path.join(
    backupRoot,
    path.basename(filePath, '.xlsx') + '_' + syncDate + '_' + suffix + '.xlsx'
  );
  const stagedPath = backupPath + '.tmp';
  let originalStat;
  try {
    originalStat = await fs.stat(filePath);
    if (!originalStat.isFile()) throw new Error('Workbook đích không phải file thường');
    await fs.copyFile(filePath, stagedPath, fsSync.constants.COPYFILE_EXCL);
    const [source, staged, afterCopyStat] = await Promise.all([
      fs.readFile(filePath), fs.readFile(stagedPath), fs.stat(filePath)
    ]);
    if (source.length !== originalStat.size || !source.equals(staged) || staged.length === 0 ||
        afterCopyStat.mtimeMs !== originalStat.mtimeMs || afterCopyStat.size !== originalStat.size ||
        afterCopyStat.ctimeMs !== originalStat.ctimeMs) {
      throw new Error('Workbook thay đổi hoặc bản sao lưu không khớp');
    }
    await fs.rename(stagedPath, backupPath);
    const verifiedBackup = await fs.readFile(backupPath);
    if (!verifiedBackup.equals(source)) throw new Error('Xác minh file sao lưu workbook không thành công');
    await writeLog('WARN', backupEvent, { filePath, backupPath, syncDate });
    return backupPath;
  } catch (error) {
    await fs.rm(backupPath, { force: true }).catch(() => {});
    await writeLog('ERROR', failureEvent, {
      filePath, backupPath, syncDate, ...normalizeError(error)
    });
    throw new Error('Không thể sao lưu workbook mẫu cũ trước khi thay: ' + error.message);
  } finally {
    await fs.rm(stagedPath, { force: true }).catch(() => {});
  }
}

async function atomicOverwrite(filePath, buffer, syncDate, exportRoot, beforeReplace = async () => {}, {
  allowIncompatibleLayoutMigration = false,
  allowUnimportedChangesMigration = false
} = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) {
    throw Object.assign(new Error('Workbook buffer is empty or not an XLSX ZIP archive'), { code: 'INVALID_XLSX_BUFFER' });
  }
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  // Inspect the existing managed workbook without mutating its helper sheets.
  // A fully applied import in this session may be rebuilt only if its mtime
  // still matches the imported file.
  let existingStat;
  try { existingStat = await fs.stat(filePath); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  let legacyLayoutBackupPath = null;
  let unimportedChangesBackupPath = null;
  if (existingStat) {
    let parsed;
    try {
      parsed = await readExcelChanges(filePath, { readOnly: true });
    } catch (error) {
      if (error.code !== 'EXCEL_SYNC_LAYOUT_INCOMPATIBLE' || !allowIncompatibleLayoutMigration) {
        if (error.code !== 'EXCEL_SYNC_LAYOUT_INCOMPATIBLE') throw error;
        throw Object.assign(new Error(
          `${error.message}. File hiện tại được giữ lại. Hãy sao lưu và đối chiếu dữ liệu trước khi chuyển sang mẫu mới.`,
          { cause: error }
        ), { code: error.code });
      }
      legacyLayoutBackupPath = await backupIncompatibleExcel(filePath, syncDate, exportRoot);
      parsed = { managed: false, changes: [] };
      await writeLog('WARN', 'EXCEL_LEGACY_LAYOUT_REBUILT_FROM_APPROVED_DB', {
        filePath, backupPath: legacyLayoutBackupPath, syncDate,
        message: 'Tạo workbook mới từ dữ liệu đã duyệt; workbook mẫu cũ được giữ trong backup.'
      });
    }
    const after = await fs.stat(filePath);
    if (after.mtimeMs !== existingStat.mtimeMs || after.size !== existingStat.size) {
      throw Object.assign(new Error('Excel đang thay đổi, hãy thử lại.'), { code: 'EXCEL_CHANGED_DURING_CHECK' });
    }
    const applied = excelDbSyncState.get(filePath);
    const existingHash = parsed.managed && parsed.changes.length ? createHash('sha256').update(await fs.readFile(filePath)).digest('hex') : null;
    if (existingHash && applied?.appliedHash !== existingHash && !(await hasImportReceipt(filePath, existingHash))) {
      if (!allowUnimportedChangesMigration) {
        throw Object.assign(new Error('Excel còn chỉnh sửa chưa nhập TiDB. Hãy xử lý trước khi cập nhật.'), { code: 'EXCEL_UNIMPORTED_CHANGES' });
      }
      unimportedChangesBackupPath = await backupIncompatibleExcel(filePath, syncDate, exportRoot, {
        backupCategory: 'unimported-changes',
        backupEvent: 'EXCEL_UNIMPORTED_CHANGES_BACKUP_CREATED',
        failureEvent: 'EXCEL_UNIMPORTED_CHANGES_BACKUP_FAILED'
      });
      await writeLog('WARN', 'EXCEL_UNIMPORTED_CHANGES_REBUILT_FROM_APPROVED_DB', {
        filePath, backupPath: unimportedChangesBackupPath, syncDate,
        changeCount: parsed.changes.length,
        message: 'Workbook có chỉnh sửa chưa nhập được sao lưu; tạo lại từ dữ liệu approved trong DB.'
      });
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
  const backupPath = unimportedChangesBackupPath || legacyLayoutBackupPath || await backupExistingExcel(filePath, syncDate, exportRoot);
  try {
    const handle = await fs.open(temporaryPath, 'wx');
    try {
      await handle.writeFile(buffer);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const staged = await fs.readFile(temporaryPath);
    if (!staged.equals(buffer)) {
      throw Object.assign(new Error('Workbook tạm không khớp dữ liệu xuất. Giữ nguyên file Excel hiện tại.'), { code: 'EXCEL_STAGE_VERIFY_FAILED' });
    }
  } catch (error) {
    await fs.rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }

  let lastError;
  for (let attempt = 1; attempt <= RETRY_COUNT; attempt += 1) {
    try {
      // Rename within the same directory is an atomic replacement when the
      // target is unlocked. NEVER delete the old workbook first: if rename
      // subsequently fails, the user must retain their last good report.
      await beforeReplace();
      await assertTargetUnchanged();
      await fs.rename(temporaryPath, filePath);
      excelDbSyncState.delete(filePath);
      await fs.rm(importReceiptPath(filePath), { force: true }).catch(async error => {
        // The workbook is already committed by rename. Diagnostics must not
        // convert a successful write into a retry of a missing temporary file.
        try { await writeLog('WARN', 'EXCEL_IMPORT_RECEIPT_REMOVE_FAILED', { filePath, ...normalizeError(error) }); } catch {}
      });
      // Pending chỉ là bản chờ khi file đang khóa. Khi lần đồng bộ mới đã ghi
      // thành công từ dữ liệu DB mới nhất, xóa pending cũ để tránh áp dụng dữ liệu cũ.
      await fs.rm(`${filePath}.pending.xlsx`, { force: true }).catch(() => {});
      return {
        saved: true,
        pendingPath: null,
        backupPath,
        legacyLayoutReplaced: Boolean(legacyLayoutBackupPath),
        unimportedChangesReplaced: Boolean(unimportedChangesBackupPath)
      };
    } catch (error) {
      lastError = error;
      if (['EXCEL_TARGET_CHANGED', 'NAS_LOCK_UNAVAILABLE'].includes(error.code)) {
        await fs.rm(temporaryPath, { force: true }).catch(() => {});
        throw error;
      }
      if (!['EPERM', 'EACCES', 'EBUSY', 'EAGAIN', 'EIO', 'ETIMEDOUT', 'ENETUNREACH', 'ECONNRESET'].includes(error.code) || attempt === RETRY_COUNT) break;
      await wait(RETRY_DELAY_MS * attempt);
    }
  }

  const pendingPath = `${filePath}.pending.xlsx`;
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

async function logPendingFiles(rootFolder) {
  let entries;
  try { entries = await fs.readdir(rootFolder, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const fullPath = path.join(rootFolder, entry.name);
    if (entry.isDirectory()) {
      await logPendingFiles(fullPath);
    } else if (entry.isFile() && entry.name.endsWith('.pending.xlsx')) {
      // Không tự đổi tên pending thành file chính. Lần đồng bộ kế tiếp phải lấy
      // lại dữ liệu DB và chạy lại workbook; pending chỉ được xóa khi ghi mới thành công.
      await writeLog('INFO', 'PENDING_FILE_WAITING_FOR_FRESH_REBUILD', { pendingPath: fullPath });
    }
  }
}

async function syncProcessReportsFirst({ date, files, processes, companyData }) {
  const normalized = (processes || [])
    .map(normalizeProcessInfo)
    .filter((item) => Number.isFinite(item.id) && item.id > 0)
    .sort((a, b) => {
      const priority = (item) => String(item.processCode || '').toUpperCase() === 'GC' ? 0 : 1;
      return priority(a) - priority(b) || Number(b.reportCount || 0) - Number(a.reportCount || 0) || a.id - b.id;
    });

  await writeLog('INFO', 'PROCESS_LIST_READY', {
    date,
    count: normalized.length,
    processes: normalized.map((item) => ({
      id: item.id,
      code: item.processCode,
      name: item.processName,
      reportCount: Number(item.reportCount || item.report_count || 0)
    }))
  });

  const supported = new Set(['GC', 'MAI', 'DO']);
  const completedReportGroups = new Set();
  for (const processInfo of normalized) {
    const code = String(processInfo.processCode || '').toUpperCase();
    const reportCount = Number(processInfo.reportCount || processInfo.report_count || 0);
    if (!supported.has(code)) {
      if (reportCount > 0) {
        files.push({
          category: 'PROCESS', processId: processInfo.id, processCode: code,
          processName: processInfo.processName, success: false, skipped: true,
          error: `Chưa có template Desktop cho công đoạn ${processInfo.processName || code}.`
        });
      }
      continue;
    }
    const reportGroup = code;
    if (completedReportGroups.has(reportGroup)) {
      await writeLog('INFO', 'PROCESS_REPORT_GROUP_ALREADY_BUILT', {
        date, processCode: code, reportGroup
      });
      continue;
    }

    // Luôn dựng file báo cáo mẫu đúng tháng, kể cả chưa có dữ liệu đã duyệt.
    // buildProcessExcelLocal sẽ làm sạch vùng dữ liệu và giữ nguyên template/công thức.
    // Nhờ đó mỗi công đoạn có báo cáo mẫu riêng; Mài và Đo không bị gộp.
    if (reportCount <= 0) {
      await writeLog('INFO', 'PROCESS_EXCEL_BUILD_EMPTY_PERIOD', {
        date,
        processCode: code,
        message: 'Kỳ chưa có báo cáo đã duyệt; vẫn tạo file mẫu đúng tháng.'
      });
    }

    await writeLog('INFO', 'PROCESS_EXCEL_LOCAL_START', {
      date, processId: processInfo.id, processCode: code, processName: processInfo.processName
    });
    try {
      const built = await buildProcessExcelLocal({
        appPath: app.getAppPath(), date, processCode: code, payload: companyData
      });
      if (built.skipped) {
        files.push({
          category: 'PROCESS', processId: processInfo.id, processCode: code,
          processName: processInfo.processName, success: true, skipped: true,
          code: built.code, message: built.message
        });
        continue;
      }
      const targetProcessInfo = {
        ...processInfo,
        processCode: built.processCode || processInfo.processCode,
        processName: built.processName || processInfo.processName
      };
      const target = await getProcessExportPath(date, targetProcessInfo, built.fileName);
      const writeResult = await atomicOverwrite(target.filePath, built.buffer, date);
      completedReportGroups.add(built.reportGroup || reportGroup);
      files.push({
        category: 'PROCESS', processId: processInfo.id, processCode: built.processCode || code,
        processName: built.processName || processInfo.processName,
        fileName: path.basename(target.filePath), filePath: target.filePath, folder: target.folder,
        size: built.buffer.length, saved: writeResult.saved, pendingPath: writeResult.pendingPath,
        success: true, localBuild: true, reportCount: built.reportCount,
        templatePath: built.sourcePath || null, templateKind: built.templateKind || null
      });
      await writeLog('INFO', 'PROCESS_EXCEL_UPDATED_LOCAL', {
        processId: processInfo.id, processCode: code, filePath: target.filePath,
        saved: writeResult.saved, pendingPath: writeResult.pendingPath,
        reportCount: built.reportCount, templatePath: built.sourcePath || null,
        templateKind: built.templateKind || null
      });
    } catch (error) {
      files.push({
        category: 'PROCESS', processId: processInfo.id, processCode: code,
        processName: processInfo.processName, success: false, localBuild: true, error: error.message
      });
      await writeLog('ERROR', 'PROCESS_EXCEL_LOCAL_FAILED', {
        date, processId: processInfo.id, processCode: code, ...normalizeError(error)
      });
      if (code === 'GC') break;
    }
  }
}


async function listExcelFiles(rootFolder) {
  const result = [];
  const header = Buffer.alloc(4);
  const walk = async (folder) => {
    let entries = [];
    try { entries = await fs.readdir(folder, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(full);
else if (
  entry.isFile() &&
  entry.name.toLowerCase().endsWith('.xlsx') &&
  !entry.name.endsWith('.pending.xlsx')
) {
  try {
    const handle = await fs.open(full, 'r');

    try {
      const { bytesRead } = await handle.read(header, 0, 4, 0);

      // XLSX thực chất là ZIP, phải bắt đầu bằng PK 03 04.
      const isValidXlsx =
        bytesRead === 4 &&
        header[0] === 0x50 &&
        header[1] === 0x4b &&
        header[2] === 0x03 &&
        header[3] === 0x04;

      if (!isValidXlsx) {
        await writeLog('WARN', 'EXCEL_FILE_SKIPPED_INVALID_XLSX', {
          filePath: full
        });
        continue;
      }
    } finally {
      await handle.close();
    }

    result.push(full);
  } catch (error) {
    await writeLog('WARN', 'EXCEL_FILE_SKIPPED_UNREADABLE', {
      filePath: full,
      ...normalizeError(error)
    });
  }
}    }
  };
  await walk(rootFolder);
  return result;
}

async function postExcelChanges(changes) {
  // Persist an intent before sending. An uncertain or partial response must
  // be reconciled by an administrator, not blindly replayed after restart.
  const rows = changes.map(change => { const { source, ...row } = change; return row; });
  const intents = new Map();
  const attemptId = randomUUID();
  rows.forEach((row, index) => {
    const data = row.data || {};
    const identity = row.create === true
      ? ['create', ...['worker_code', 'process_code', 'work_date', 'shift', 'machine_no', 'product_name'].map(field => String(data[field] ?? '').trim().toUpperCase())]
      : ['edit', Number(row.id)];
    const key = createHash('sha256').update(JSON.stringify([API_BASE_URL, ...identity])).digest('hex');
    const entries = intents.get(key) || [];
    entries.push({ identity, expectedUpdatedAt: row.expected_updated_at || null, rowHash: createHash('sha256').update(JSON.stringify(row)).digest('hex'), sourceFile: path.basename(String(changes[index]?.source?.file || '')), index });
    intents.set(key, entries);
  });
  const keys = [...intents.keys()].sort();
  const folder = path.join(app.getPath('userData'), 'excel-import-inflight');
  await fs.mkdir(folder, { recursive: true });
  const acquired = [];
  // A durable all-success outcome can resolve an orphaned marker from the
  // same attempt. Never infer success from age or from a different attempt.
  for (const key of keys) {
    const target = path.join(folder, key + '.json');
    try {
      const marker = JSON.parse(await fs.readFile(target, 'utf8'));
      if (marker.version !== 3 || marker.key !== key || !/^[0-9a-f-]{36}$/i.test(marker.attemptId || '')) continue;
      const outcome = JSON.parse(await fs.readFile(path.join(app.getPath('userData'), 'excel-import-outcomes', marker.attemptId + '.json'), 'utf8'));
      const entry = outcome.entries?.find(item => item.key === key);
      if (outcome.version !== 2 || outcome.attemptId !== marker.attemptId || outcome.failed !== 0 ||
          !Array.isArray(outcome.results) || outcome.results.length !== outcome.succeeded ||
          !outcome.results.every(item => item.success === true) ||
          JSON.stringify(entry?.rows) !== JSON.stringify(marker.entries)) continue;
      // Keep the marker: a known successful previous submission must not
      // be blindly sent again. Surface the outcome for manual reconciliation.
      await writeLog('WARN', 'EXCEL_IMPORT_PREVIOUS_SUCCESS_FOUND', { key, attemptId: marker.attemptId });
    } catch (error) {
      if (error.code !== 'ENOENT') await writeLog('WARN', 'EXCEL_IMPORT_OUTCOME_READ_FAILED', { key, ...normalizeError(error) });
    }
  }
  try {
    for (const key of keys) {
      const target = path.join(folder, key + '.json');
      const handle = await fs.open(target, 'wx');
      acquired.push(target);
      try { await handle.writeFile(JSON.stringify({ version: 3, attemptId, startedAt: new Date().toISOString(), key, entries: intents.get(key) })); await handle.sync(); }
      finally { await handle.close(); }
    }
  } catch (error) {
    for (const target of acquired) await fs.rm(target, { force: true }).catch(() => {});
    throw Object.assign(new Error('Có yêu cầu nhập trước chưa được đối chiếu. Không tự động gửi lại.'), { code: 'EXCEL_IMPORT_RECONCILIATION_REQUIRED', cause: error });
  }
  const release = async () => {
    for (const target of acquired) await fs.rm(target, { force: true }).catch(error => writeLog('WARN', 'EXCEL_IMPORT_INTENT_RELEASE_FAILED', normalizeError(error)));
  };
  const response = await authenticatedFetch(`${API_BASE_URL}/production/excel-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ changes })
  });
  if (response.status === 401 || response.status === 403) {
    const error = new Error('Tài khoản hiện tại không có quyền đồng bộ chỉnh sửa Excel về DB.');
    error.code = 'EXCEL_DB_SYNC_FORBIDDEN';
    await release();
    throw error;
  }
  const payload = await response.json().catch(() => ({}));
  if (![200, 207].includes(response.status)) throw new Error(payload.message || `Đồng bộ Excel về DB lỗi HTTP ${response.status}`);
  if (!Number.isInteger(payload.succeeded) || !Number.isInteger(payload.failed) || payload.succeeded < 0 || payload.failed < 0 || payload.succeeded + payload.failed !== changes.length) {
    throw Object.assign(new Error('Backend trả kết quả nhập không đầy đủ; cần đối chiếu trước khi thử lại.'), { code: 'EXCEL_IMPORT_OUTCOME_UNKNOWN' });
  }
  if (!Array.isArray(payload.results) || payload.results.length !== changes.length ||
      payload.results.some(item => typeof item?.success !== 'boolean') ||
      payload.results.filter(item => item.success).length !== payload.succeeded) {
    throw Object.assign(new Error('Kết quả từng dòng không khớp tổng số; cần đối chiếu trước khi thử lại.'), { code: 'EXCEL_IMPORT_OUTCOME_UNKNOWN' });
  }
  // Preserve the authoritative response before removing any in-flight marker.
  const outcomeFolder = path.join(app.getPath('userData'), 'excel-import-outcomes');
  await fs.mkdir(outcomeFolder, { recursive: true });
  const outcomePath = path.join(outcomeFolder, attemptId + '.json');
  const outcomeHandle = await fs.open(outcomePath, 'wx');
  try {
    await outcomeHandle.writeFile(JSON.stringify({
      version: 2, attemptId, completedAt: new Date().toISOString(), keys,
      entries: keys.map(key => ({ key, rows: intents.get(key) })),
      succeeded: payload.succeeded, failed: payload.failed,
      results: payload.results.map(item => ({ id: item.id, success: item.success, code: item.code, updated_at: item.updated_at, version: item.version }))
    }));
    await outcomeHandle.sync();
  } finally { await outcomeHandle.close(); }
  if (payload.failed === 0) await release();
  else {
    await writeLog('WARN', 'EXCEL_IMPORT_RECONCILIATION_REQUIRED', { keys, succeeded: payload.succeeded, failed: payload.failed, results: Array.isArray(payload.results) ? payload.results.map(item => ({ id: item.id, success: item.success, code: item.code, updated_at: item.updated_at })) : [] });
  }
  return payload;
}


async function previewEditedExcelFilesToDb({ yearMonth = '' } = {}) {
  const files = await listExcelFiles(getExportRoot());
  const changes = [];
  const helperUpdatedFiles = [];
  const helperUpdateErrors = [];
  const readErrors = [];
  for (const filePath of files.sort()) {
    let parsed;
    try {
      const hash = createHash('sha256').update(await fs.readFile(filePath)).digest('hex');
      if (excelDbSyncState.get(filePath)?.appliedHash === hash || await hasImportReceipt(filePath, hash)) continue;
      parsed = await readExcelChanges(filePath, { readOnly: true });
      if (hash !== createHash('sha256').update(await fs.readFile(filePath)).digest('hex')) throw new Error('Workbook changed during preview');
    } catch (error) {
      await writeLog('WARN', 'EXCEL_DB_PREVIEW_READ_SKIPPED', { filePath, ...normalizeError(error) });
      readErrors.push(filePath);
      continue;
    }
    if (!parsed?.managed) continue;
    if (parsed.helperUpdated) helperUpdatedFiles.push(path.basename(filePath));
    if (parsed.helperUpdateError) helperUpdateErrors.push({ file: path.basename(filePath), message: parsed.helperUpdateError });
    if (!parsed.changes?.length) continue;
    if (yearMonth && !parsed.yearMonth) {
      readErrors.push(filePath);
      await writeLog('WARN', 'EXCEL_DB_PREVIEW_MONTH_UNKNOWN', { filePath });
      continue;
    }
    if (yearMonth && parsed.yearMonth !== yearMonth) continue;
    for (const change of parsed.changes) {
      changes.push({
        ...change,
        filePath,
        yearMonth: parsed.yearMonth || null
      });
    }
  }
  return {
    detected: changes.length,
    changes,
    yearMonth: yearMonth || null,
    helperUpdatedFiles,
    helperUpdateErrors,
    readErrors
  };
}

async function syncEditedExcelFilesToDb({ source = 'watcher', yearMonth = '', snapshot = null } = {}) {
  if (excelDbSyncRunning || syncRunning || quitting) return { skipped: true, reason: 'busy' };
  excelDbSyncRunning = true;
  try {
    const token = await waitForUsableRendererToken('', 2_000);
    if (!token) return { skipped: true, reason: 'no-token' };
    if (source === 'manual-db-sync') {
      const preview = await previewEditedExcelFilesToDb({ yearMonth });
      if (preview.readErrors.length) throw new Error('Không đọc được đầy đủ workbook. Hãy đóng Excel và xem trước lại.');
      if (!snapshot || snapshot.token !== token || snapshot.yearMonth !== yearMonth || snapshot.hash !== createHash('sha256').update(JSON.stringify(preview.changes)).digest('hex')) throw new Error('Dữ liệu hoặc phiên đăng nhập đã thay đổi. Hãy xem trước lại.');
    }
    const files = await listExcelFiles(getExportRoot());
    let detected = 0;
    let succeeded = 0;
    let failed = 0;
    const remaining = new Set((snapshot?.changes || []).map(change => change.filePath));
    const changedMonths = new Set();
    let halted = false;
    for (const filePath of files) {
      if (halted) break;
      let stat;
      try { stat = await fs.stat(filePath); } catch { failed += 1; continue; }
      const state = excelDbSyncState.get(filePath) || { mtimeMs: 0, versions: new Map() };
      let parsed;
      let inputHash;
      try {
        inputHash = createHash('sha256').update(await fs.readFile(filePath)).digest('hex');
        if (state.appliedHash === inputHash || await hasImportReceipt(filePath, inputHash)) { remaining.delete(filePath); continue; }
        parsed = await readExcelChanges(filePath, { readOnly: true });
        if (inputHash !== createHash('sha256').update(await fs.readFile(filePath)).digest('hex')) throw new Error('Workbook changed during import read');
      } catch (error) {
        // File đang mở/đang save có thể tạm thời không đọc được; vòng sau sẽ thử lại.
        await writeLog('WARN', 'EXCEL_DB_SYNC_READ_SKIPPED', { filePath, source, ...normalizeError(error) });
        failed += 1;
        continue;
      }
      if (!parsed.managed) { excelDbSyncState.set(filePath, { ...state, mtimeMs: stat.mtimeMs }); continue; }
      if (yearMonth && parsed.yearMonth !== yearMonth) continue;
      if (!parsed.changes.length) { excelDbSyncState.set(filePath, { ...state, mtimeMs: stat.mtimeMs }); continue; }
      // The workbook snapshot is the optimistic-lock baseline. A version
      // from a previous successful sync must not authorize an older workbook.
      if (snapshot) {
        const expected = snapshot.changes.filter(change => change.filePath === filePath);
        const actual = parsed.changes.map(change => ({ ...change, filePath, yearMonth: parsed.yearMonth || null }));
        if (JSON.stringify(expected) !== JSON.stringify(actual)) { remaining.delete(filePath); failed += Math.max(expected.length, actual.length, 1); detected += Math.max(expected.length, actual.length); continue; }
        remaining.delete(filePath);
      }
      const failedBeforeFile = failed;
      const succeededBeforeFile = succeeded;
      detected += parsed.changes.length;
      if (/^\d{4}-\d{2}$/.test(String(parsed.yearMonth || ''))) changedMonths.add(parsed.yearMonth);
      for (let index = 0; index < parsed.changes.length; index += 100) {
        const chunk = parsed.changes.slice(index, index + 100);
        try {
          const result = await postExcelChanges(chunk);
          succeeded += Number(result.succeeded || 0);
          failed += Number(result.failed || 0);
          for (const item of result.results || []) {
            if (item.success && item.updated_at) state.versions.set(Number(item.id), item.updated_at);
            if (!item.success) await writeLog('WARN', 'EXCEL_DB_SYNC_ROW_FAILED', { filePath, reportId: item.id, code: item.code, message: item.message });
          }
          if (result.failed > 0) {
            halted = true;
            failed += parsed.changes.length - index - chunk.length;
            break;
          }
        } catch (error) {
          halted = true;
          failed += chunk.length;
          await writeLog('ERROR', 'EXCEL_DB_SYNC_BATCH_FAILED', { filePath, source, count: chunk.length, ...normalizeError(error) });
          if (error.code === 'EXCEL_DB_SYNC_FORBIDDEN') return { detected, succeeded, failed, forbidden: true };
          failed += parsed.changes.length - index - chunk.length;
          break;
        }
      }
      // A partially applied workbook must not be marked fully consumed.
      // Keep the original optimistic-lock baseline; never authorize stale rows.
      if (failed === failedBeforeFile && succeeded - succeededBeforeFile === parsed.changes.length) {
        excelDbSyncState.set(filePath, { mtimeMs: stat.mtimeMs, appliedHash: inputHash, versions: state.versions });
        await saveImportReceipt(filePath, inputHash);
      }
    }
    if (remaining.size) {
      const unprocessed = (snapshot?.changes || []).filter(change => remaining.has(change.filePath)).length;
      failed += unprocessed;
      detected += unprocessed;
      await writeLog('WARN', 'EXCEL_DB_SYNC_SNAPSHOT_FILES_MISSING', { files: [...remaining] });
    }
    if (detected > 0 || failed > 0) {
      await writeLog('INFO', 'EXCEL_DB_SYNC_FINISH', { source, detected, succeeded, failed, changedMonths: [...changedMonths] });
      if (source === 'watcher') sendRenderer('ktc-excel-db-sync-result', { detected, succeeded, failed });
      if (succeeded > 0 && succeeded === detected && failed === 0 && !syncRunning && source === 'watcher') {
        for (const yearMonth of changedMonths) {
          void enqueueManualExcelSync({ date: `${yearMonth}-01`, scope: 'month', source: 'excel-db-rebuild' }).catch((error) =>
            writeLog('ERROR', 'EXCEL_DB_REBUILD_FAILED', { yearMonth, ...normalizeError(error) })
          );
        }
      }
    }
    return { detected, succeeded, failed, changedMonths: [...changedMonths] };
  } finally {
    excelDbSyncRunning = false;
  }
}

function startExcelDbSyncWatcher() {
  // Excel -> DB chỉ chạy khi người quản lý bấm nút và xác nhận.
  // Không tự đẩy dữ liệu khi người dùng đang sửa dở workbook.
  if (excelDbSyncTimer) clearInterval(excelDbSyncTimer);
  excelDbSyncTimer = null;
}

const { getRetryMonthsPath, readRetryMonths, recordRetryMonth } = createExcelRetryJournal({
  apiBaseUrl: API_BASE_URL,
  getExportRoot,
  nasExportRoot: NAS_EXPORT_ROOT,
  getUserDataPath: () => app.getPath('userData')
});
async function performSyncSingleMonth({ date, source, processCodes = null }) {
  const partial = Array.isArray(processCodes);
  const storeTest = require('../package.json').ktcStoreDistribution === true;
  const expectedFileCount = partial ? processCodes.length : Object.keys(getProcessSheets()).length + 1;
  const startedAt = Date.now();
  const syncId = randomUUID();
  const logSync = (level, event, details = {}) => writeLog(level, event, { ...details, syncId, date });
  if (!partial) await recordRetryMonth(date, true).catch(error => writeLog('WARN', 'EXCEL_RETRY_JOURNAL_FAILED', normalizeError(error)));
  await logSync('INFO', 'SYNC_START', {
    source,
    date,
    mode: 'desktop-local-monthly-workbooks',
    excelEngine: 'desktop-local',
    backendRole: 'approved-data-only'
  });

  const root = getExportRoot();

  // Reuse the authenticated token already resolved for this export job.
  // Renderer storage can be temporarily empty while the frontend refreshes.
  const token = await waitForUsableRendererToken(currentToken, 8_000);
  if (!token) throw new Error('Chưa đăng nhập hoặc phiên đăng nhập chưa được làm mới.');
  currentToken = token;

  const files = [];
  const mirrorErrors = [];
  const sameWindowsPath = (left, right) =>
    path.win32.resolve(left).toLowerCase() === path.win32.resolve(right).toLowerCase();
  const mirrorRoot = acceptance || storeTest || process.platform !== 'win32' ? null
    : sameWindowsPath(root, NAS_EXPORT_ROOT) ? LOCAL_FALLBACK_EXPORT_ROOT : NAS_EXPORT_ROOT;
  const manifestEntries = [];
  let mirrorSavedCount = 0;
  let mirrorReady = false;
  let mirrorFolder;
  let monthLock;
  let nasLockError;
  const isNasRoot = candidate => process.platform === 'win32' && sameWindowsPath(candidate, NAS_EXPORT_ROOT);
  const isOtherUncRoot = candidate => process.platform === 'win32' &&
    path.win32.resolve(candidate).startsWith(String.fromCharCode(92, 92)) && !isNasRoot(candidate);
  async function assertNasWriteAllowed(candidate) {
    if (storeTest && (isNasRoot(candidate) || isOtherUncRoot(candidate))) throw new Error('Store TEST không được ghi NAS.');
    if (isOtherUncRoot(candidate)) {
      throw Object.assign(new Error('Đường dẫn mạng tùy chỉnh chưa có khóa đồng bộ tương ứng. Giữ nguyên workbook đích.'), { code: 'NAS_LOCK_UNAVAILABLE' });
    }
    if (!isNasRoot(candidate)) return;
    try {
      if (!monthLock || nasLockError) throw new Error('NAS lock unavailable');
      const owner = JSON.parse(await fs.readFile(monthLock.lockPath, 'utf8'));
      if (owner.ownerId !== monthLock.ownerId) throw new Error('NAS lock ownership changed');
    } catch (error) {
      nasLockError = error;
      throw Object.assign(new Error('NAS chưa có khóa đồng bộ hợp lệ; giữ yêu cầu để thử lại.'), { code: 'NAS_LOCK_UNAVAILABLE', cause: error });
    }
  }

  async function saveMonthlyCopy(filePath, buffer) {
    // Only skip a rewrite if the exact generated bytes already exist.
    // Preserve NAS ownership checks and the final manifest verification.
    const expectedHash = createHash('sha256').update(buffer).digest('hex');
    async function saveIfChanged(target, targetRoot) {
      await assertNasWriteAllowed(targetRoot);
      if (snapshotCacheEnabled) {
        try {
          const stat = await fs.stat(target);
          if (stat.isFile() && stat.size === buffer.length &&
              createHash('sha256').update(await fs.readFile(target)).digest('hex') === expectedHash) {
            await assertNasWriteAllowed(targetRoot);
            return { saved: true, unchanged: true };
          }
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      return atomicOverwrite(target, buffer, date, targetRoot, () => assertNasWriteAllowed(targetRoot), {
        allowIncompatibleLayoutMigration: !partial && source === 'manual:yearly',
        allowUnimportedChangesMigration: !partial && source === 'manual:yearly'
      });
    }
    let primary;
    try {
      await assertNasWriteAllowed(root);
      primary = await saveIfChanged(filePath, root);
      if (primary.saved && createHash('sha256').update(await fs.readFile(filePath)).digest('hex') !== createHash('sha256').update(buffer).digest('hex')) {
        throw new Error('Nội dung workbook chính không khớp');
      }
    } catch (error) {
      primary = { saved: false, error: error.message };
      await logSync('ERROR', 'MONTHLY_EXCEL_PRIMARY_FAILED', { date, filePath, ...normalizeError(error) });
    }
    const entry = { fileName: path.basename(filePath), sha256: expectedHash, size: buffer.length, primarySaved: primary.saved === true, mirrorSaved: false };
    manifestEntries.push(entry);
    if (!mirrorFolder) return primary;

    const mirrorPath = path.join(mirrorFolder, path.basename(filePath));
    try {
      await assertNasWriteAllowed(mirrorRoot);
      if (!mirrorReady) {
        await fs.mkdir(mirrorFolder, { recursive: true });
        mirrorReady = true;
      }
      const mirror = await saveIfChanged(mirrorPath, mirrorRoot);
      if (!mirror.saved) throw new Error('Chưa thay được file đích');
      const actualHash = createHash('sha256').update(await fs.readFile(mirrorPath)).digest('hex');
      if (actualHash !== expectedHash) throw new Error('Nội dung workbook bản sao không khớp');
      mirrorSavedCount += 1;
      entry.mirrorSaved = true;
      await logSync('INFO', 'MONTHLY_EXCEL_COPY_SAVED', { date, mirrorPath });
    } catch (error) {
      mirrorReady = false;
      mirrorErrors.push(mirrorPath);
      await logSync('WARN', 'MONTHLY_EXCEL_COPY_FAILED', { date, mirrorPath, ...normalizeError(error) });
    }
    return primary;
  }
  try {
    // Excel -> DB không tự chạy trong lúc export. DB đã duyệt là nguồn dữ liệu duy nhất.
    await logSync('INFO', 'EXCEL_DB_PRECHECK_SKIPPED_FOR_DB_EXPORT', {
      date,
      source,
      reason: 'DB_IS_AUTHORITATIVE_FOR_EXCEL_EXPORT'
    });

    // Acquire the shared NAS month lock before fetching the authoritative snapshot.
    // Fail closed if another cooperating Desktop owns the lock. Never steal it by age.
    if (!acceptance && !storeTest && process.platform === 'win32') {
      try {
      const lockFolder = path.join(NAS_EXPORT_ROOT, date.slice(0, 4), date.slice(5, 7));
      await fs.mkdir(lockFolder, { recursive: true });
      const lockPath = path.join(lockFolder, '.ktc-month-export.lock');
      let handle;
      try {
        handle = await fs.open(lockPath, 'wx');
      } catch (error) {
        if (error.code === 'EEXIST') {
          // Never reclaim a remote lock based on age or a guessed PID.
          // Expose owner details for an administrator to verify externally.
          let owner = null;
          try {
            const stat = await fs.stat(lockPath);
            if (stat.size <= 4096) {
              const value = JSON.parse(await fs.readFile(lockPath, 'utf8'));
              owner = { host: String(value.host || '').slice(0, 255), pid: Number(value.pid) || null, startedAt: String(value.startedAt || '').slice(0, 40) };
            }
          } catch {}
          await logSync('WARN', 'NAS_MONTH_LOCK_OWNER_REVIEW_REQUIRED', { date, lockPath, owner });
        }
        throw error;
      }
      const ownerId = randomUUID();
      monthLock = { handle, lockPath, ownerId };
      await handle.writeFile(JSON.stringify({ ownerId, host: os.hostname(), pid: process.pid, startedAt: new Date().toISOString() }));
      await handle.sync();
      } catch (error) {
        nasLockError = error;
        await logSync('WARN', 'NAS_MONTH_LOCK_UNAVAILABLE_LOCAL_ONLY', { date, ...normalizeError(error) });
      }
    }
    const fetchStarted = Date.now();
    const snapshotToken = currentToken;
    const companyData = partial ? await fetchCompanyData(date, processCodes, snapshotCacheEnabled)
      : await require('./segmentedCompanyExport.cjs').fetchCompleteCompanyData({date,codes:Object.keys(getProcessSheets()),fetchData:snapshotCacheEnabled
        ? (d,c) => fetchCompanyData(d,c,true) : fetchCompanyData});
    const cacheKey = snapshotCacheEnabled && snapshotToken === currentToken
      ? snapshotKey({ apiBaseUrl: API_BASE_URL, token: snapshotToken, date, payload: companyData }) : null;
    const processCounts = Object.fromEntries(
      Object.entries(companyData?.processes || {}).map(([code, data]) => [
        code,
        {
          reports: Array.isArray(data?.reports) ? data.reports.length : 0,
          deductionTypes: Array.isArray(data?.deductionTypes) ? data.deductionTypes.length : 0,
          defectTypes: Array.isArray(data?.defectTypes) ? data.defectTypes.length : 0
        }
      ])
    );
    const totalReportCount = Object.values(processCounts).reduce(
      (sum, item) => sum + Number(item?.reports || 0),
      0
    );

    await logSync('INFO', 'COMPANY_DATA_RECEIVED', {
      date,
      yearMonth: companyData?.yearMonth || String(date).slice(0, 7),
      dataSource: companyData?.dataSource || 'unknown',
      totalReportCount,
      processCounts,
      elapsedMs: Date.now() - fetchStarted
    });

    const requestedYearMonth = String(date).slice(0, 7);
    if (String(companyData?.yearMonth || '').slice(0, 7) !== requestedYearMonth) {
      throw Object.assign(
        new Error(
          `Sai kỳ dữ liệu Excel: yêu cầu ${requestedYearMonth}, nhận ${companyData?.yearMonth || 'trống'}.`
        ),
        { code: 'COMPANY_DATA_YEAR_MONTH_MISMATCH' }
      );
    }

    if (totalReportCount === 0) {
      const yearMonth = String(date).slice(0, 7);

     await logSync('INFO', 'MONTHLY_WORKBOOK_SKIPPED_NO_DATA', {
       date,
        yearMonth,
       source,
        reason: 'NO_APPROVED_DATA',
        message: `Tháng ${yearMonth} chưa có báo cáo approved, không tạo/ghi đè Excel.`
      });

      const result = {
        success: true,
        partialSuccess: false,
        skipped: true,
        code: 'NO_APPROVED_DATA',
        message: `Tháng ${yearMonth} chưa có dữ liệu approved. Không tạo file Excel.`,
       date,
      files: [],
       rootFolder: root,
       savedAt: new Date().toISOString(),
       elapsedMs: Date.now() - startedAt,
       excelEngine: 'desktop-local',
       backendRole: 'approved-data-only'
      };

      await logSync('INFO', 'SYNC_FINISH', {
       source,
       date,
       fileCount: 0,
       success: true,
        skipped: true,
        code: 'NO_APPROVED_DATA',
        excelEngine: 'desktop-local',
        elapsedMs: result.elapsedMs
      });

      if (!partial) await recordRetryMonth(date, false).catch(error => writeLog('WARN', 'EXCEL_RETRY_JOURNAL_FAILED', normalizeError(error)));
      return result;
    }

    const [year, month] = date.split('-');
    const folder = path.join(root, year, month);
    if (!isNasRoot(root) || !nasLockError) await logPendingFiles(folder);
    if (mirrorRoot) {
      mirrorFolder = path.join(mirrorRoot, year, month);
      try {
        await assertNasWriteAllowed(mirrorRoot);
        await fs.mkdir(mirrorFolder, { recursive: true });
        mirrorReady = true;
      } catch (error) {
        await logSync('WARN', 'MONTHLY_EXCEL_COPY_FOLDER_FAILED', { date, mirrorFolder, ...normalizeError(error) });
      }
    }

    await logSync('INFO', 'MONTHLY_SPLIT_WORKBOOKS_START', {
      date,
      folder,
      expectedFileCount,
      excelEngine: 'desktop-local'
    });

    const cachedWorkbookSet = excelSnapshotCache.get(cacheKey);
    if (cachedWorkbookSet) await logSync('INFO', 'EXCEL_SNAPSHOT_CACHE_HIT', { date, ...excelSnapshotCache.stats() });
    const built = cachedWorkbookSet || await buildSplitMonthlyWorkbooksLocal({
      appPath: app.getAppPath(),
      date,
      payload: companyData,
      onStageTiming: async (details) => { await logSync('INFO', 'EXCEL_STAGE_TIMING', details); },
      onTemplateLoaded: async (details) => {
        await logSync('INFO', 'ORIGINAL_TEMPLATE_LOADED', { date, ...details });
      }
    });

    const expectedProcessCodes = partial ? processCodes : Object.keys(getProcessSheets());
    const builtProcessCodes = (built.processes || []).map((item) => String(item.processCode || '').toUpperCase());
    const missingProcessCodes = expectedProcessCodes.filter((code) => !builtProcessCodes.includes(code));
    if (missingProcessCodes.length || builtProcessCodes.length !== expectedProcessCodes.length) {
      throw Object.assign(
        new Error(`Thiếu workbook công đoạn: ${missingProcessCodes.join(', ') || 'danh sách công đoạn không khớp'}.`),
        { code: 'MONTHLY_PROCESS_WORKBOOKS_INCOMPLETE' }
      );
    }

    // Validate the complete output set before replacing any existing workbook.
    const outputNames = new Set();
    for (const item of [built.summary, ...built.processes].filter(Boolean)) {
      if (!Buffer.isBuffer(item.buffer) || item.buffer.length < 4 || item.buffer.readUInt32LE(0) !== 0x04034b50) {
        throw new Error('Workbook không hợp lệ: ' + item.fileName);
      }
      const name = safeFileName(item.fileName, '').toLowerCase();
      if (!name || outputNames.has(name)) throw new Error('Tên workbook thiếu hoặc trùng: ' + name);
      outputNames.add(name);
    }
    for (const item of built.processes) {
      const expected = processCounts[item.processCode]?.reports || 0;
      if (Number(item.result?.reportCount ?? item.reportCount) !== expected) {
        throw new Error('Số báo cáo workbook không khớp: ' + item.processCode);
      }
    }

    // File tổng hợp: 00_TONG_HOP_SAN_XUAT_MM-YYYY.xlsx
    if (partial && built.summary) throw new Error('Không được ghi tổng hợp với dữ liệu một phần.');
    if (!partial && !built.summary) throw new Error('Thiếu workbook tổng hợp.');
    if (!cachedWorkbookSet && cacheKey && snapshotToken === currentToken) {
      const stored = excelSnapshotCache.put(cacheKey, built);
      await logSync('INFO', 'EXCEL_SNAPSHOT_CACHE_MISS', { date, stored, ...excelSnapshotCache.stats() });
    }
    if (!partial) {
    const summaryFilePath = path.join(
      folder,
      safeFileName(
        built.summary.fileName,
        `00_TONG_HOP_SAN_XUAT_${month}-${year}.xlsx`
      )
    );
    const summaryWrite = await saveMonthlyCopy(summaryFilePath, built.summary.buffer);
    files.push({
      category: 'MONTHLY_SUMMARY',
      processId: -1,
      processCode: 'ALL',
      processName: 'Tổng hợp sản xuất tháng',
      fileName: path.basename(summaryFilePath),
      filePath: summaryFilePath,
      folder,
      size: built.summary.buffer.length,
      saved: summaryWrite.saved,
      pendingPath: summaryWrite.pendingPath,
      backupPath: summaryWrite.backupPath,
      success: summaryWrite.saved === true,
      source: 'desktop-local',
      formulaReplacementCount: built.summary.formulaReplacementCount
    });

    }
    // Full export retains all process workbooks; scoped export writes only selected processes.
    for (const processBuilt of built.processes || []) {
      // Keep all process .xlsx files beside the monthly summary; never
      // create per-process subfolders or mutate the source template.
      const processFolder = folder;

      const filePath = path.join(
        processFolder,
        safeFileName(
          processBuilt.fileName,
          `${processBuilt.processCode || 'PROCESS'}_${month}-${year}.xlsx`
        )
      );
      const writeResult = await saveMonthlyCopy(filePath, processBuilt.buffer);

      files.push({
        category: 'MONTHLY_PROCESS',
        processId: -1,
        processCode: processBuilt.processCode,
        processName: processBuilt.processName,
        fileName: path.basename(filePath),
        filePath,
        folder: processFolder,
        size: processBuilt.buffer.length,
        saved: writeResult.saved,
        pendingPath: writeResult.pendingPath,
        backupPath: writeResult.backupPath,
        legacyLayoutReplaced: writeResult.legacyLayoutReplaced === true,
        unimportedChangesReplaced: writeResult.unimportedChangesReplaced === true,
        success: writeResult.saved === true,
        source: 'desktop-local',
        sheetResult: processBuilt.result,
        formulaReplacementCount: processBuilt.formulaReplacementCount
      });

      await logSync('INFO', 'PROCESS_EXCEL_UPDATED_LOCAL', {
        date,
        processCode: processBuilt.processCode,
        processName: processBuilt.processName,
        filePath,
        size: processBuilt.buffer.length,
        saved: writeResult.saved,
        pendingPath: writeResult.pendingPath || null
      });
    }

    // Recheck the entire output set before publishing the audit manifest.
    for (const entry of manifestEntries) {
      for (const [targetRoot, statusKey] of [[root, 'primarySaved'], [mirrorRoot, 'mirrorSaved']]) {
        if (!targetRoot || !entry[statusKey]) continue;
        const target = path.join(targetRoot, year, month, entry.fileName);
        try {
          await assertNasWriteAllowed(targetRoot);
          const actualHash = createHash('sha256').update(await fs.readFile(target)).digest('hex');
          if (actualHash !== entry.sha256) throw new Error('Workbook changed before manifest publication');
        } catch (error) {
          entry[statusKey] = false;
          if (statusKey === 'primarySaved') {
            const file = files.find(item => item.fileName === entry.fileName);
            if (file) { file.success = false; file.saved = false; file.error = error.message; }
          } else {
            mirrorSavedCount -= 1;
            mirrorErrors.push(target);
          }
          await logSync('WARN', 'MONTHLY_FINAL_VERIFICATION_FAILED', { target, ...normalizeError(error) });
        }
      }
    }
    // Publish an audit manifest only after all workbook writes have been attempted.
    const manifest = Buffer.from(JSON.stringify({ version: 1, syncId, yearMonth: requestedYearMonth, exportedAt: new Date().toISOString(), totalReportCount, processCounts, files: manifestEntries }, null, 2));
    for (const targetRoot of [root, mirrorRoot].filter(Boolean)) {
      const targetFolder = path.join(targetRoot, year, month);
      const target = path.join(targetFolder, partial ? '.ktc-export-manifest-' + [...processCodes].sort().join('-') + '.json' : '.ktc-export-manifest.json');
      const temp = target + '.' + randomUUID() + '.tmp';
      try {
        await assertNasWriteAllowed(targetRoot);
        await fs.mkdir(targetFolder, { recursive: true });
        await fs.writeFile(temp, manifest, { flag: 'wx' });
        await assertNasWriteAllowed(targetRoot);
        await fs.rename(temp, target);
        if (!(await fs.readFile(target)).equals(manifest)) throw new Error('Manifest readback mismatch');
      } catch (error) {
        await fs.rm(temp, { force: true }).catch(() => {});
        if (targetRoot === root) files.push({ category: 'MANIFEST', success: false, error: error.message });
        else mirrorErrors.push(target);
        await logSync('WARN', 'MONTHLY_MANIFEST_FAILED', { target, ...normalizeError(error) });
      }
    }

    await logSync('INFO', 'MONTHLY_SPLIT_WORKBOOKS_UPDATED', {
      date,
      folder,
      fileCount: files.length,
      source: 'desktop-local',
      files: files.map((file) => ({
        processCode: file.processCode,
        processName: file.processName,
        fileName: file.fileName,
        saved: file.saved
      }))
    });
  } catch (error) {
    files.push({
      category: 'MONTHLY',
      processId: -1,
      processCode: 'ALL',
      processName: 'Báo cáo sản xuất tháng',
      success: false,
      source: 'desktop-local',
      error: error.message,
      code: error.code || null
    });
    await logSync('ERROR', 'MONTHLY_WORKBOOK_FAILED', {
      date,
      source,
      excelEngine: 'desktop-local',
      ...normalizeError(error)
    });
  } finally {
    if (monthLock) {
      await monthLock.handle.close().catch(error => writeLog('WARN', 'MONTH_LOCK_CLOSE_FAILED', normalizeError(error)));
      try {
        const owner = JSON.parse(await fs.readFile(monthLock.lockPath, 'utf8'));
        if (owner.ownerId !== monthLock.ownerId) {
          await logSync('WARN', 'MONTH_LOCK_OWNER_CHANGED', { lockPath: monthLock.lockPath });
        } else {
          await fs.unlink(monthLock.lockPath);
        }
      } catch (error) {
        await logSync('WARN', 'MONTH_LOCK_RELEASE_FAILED', { lockPath: monthLock.lockPath, ...normalizeError(error) });
      }
    }
  }

  const primarySuccess = files.length === expectedFileCount && files.every((file) => file.success === true);
  const success = primarySuccess && (!mirrorRoot || mirrorSavedCount === expectedFileCount) && mirrorErrors.length === 0;
  if (success && !partial) await recordRetryMonth(date, false).catch(error => writeLog('WARN', 'EXCEL_RETRY_JOURNAL_FAILED', normalizeError(error)));
  const primarySavedCount = files.filter((file) => file.success).length;
  const result = {
    success,
    mirrorFolder,
    mirrorErrors,
    primarySavedCount,
    mirrorSavedCount,
    partialSuccess: !success && (primarySavedCount > 0 || mirrorSavedCount > 0),
    message: mirrorFolder
      ? `Đã lưu ${primarySavedCount}/${expectedFileCount} file Excel tại ${path.join(root, date.slice(0, 4), date.slice(5, 7))} và ${mirrorSavedCount}/${expectedFileCount} file tại ${mirrorFolder}.`
      : success
        ? `Đã cập nhật ${expectedFileCount} file Excel tại ${root}.`
        : 'Không thể cập nhật đủ file Excel tháng. Xem desktop.log để biết chi tiết.',
    date,
    files,
    rootFolder: root,
    savedAt: new Date().toISOString(),
    elapsedMs: Date.now() - startedAt,
    excelEngine: 'desktop-local',
    backendRole: 'approved-data-only'
  };

  await logSync('INFO', 'SYNC_FINISH', {
    source,
    date,
    fileCount: files.length,
    expectedFileCount,
    primarySavedCount,
    mirrorSavedCount,
    mirrorErrorCount: mirrorErrors.length,
    partialSuccess: result.partialSuccess,
    success,
    excelEngine: 'desktop-local',
    elapsedMs: result.elapsedMs
  });
  return result;
}
async function performSync({ date, source, months = null, expectedRoot = null }) {
  const startedAt = Date.now();
  assertDate(date);
  const [year] = date.split('-');
  const root = getExportRoot();
  if (expectedRoot && root !== expectedRoot) throw new Error('Thư mục xuất Excel đã thay đổi. Hãy khôi phục thư mục cũ trước khi xuất lại.');
  const requestedMonths = months || Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const monthResults = [];
  await writeLog('INFO', 'YEARLY_APPROVED_EXPORT_START', {
    year, source, monthsRequested: requestedMonths.length, policy: 'ALL_APPROVED_REPORTS_BY_MONTH'
  });

  for (const yearMonth of requestedMonths) {
    const monthText = yearMonth.slice(5);
    const monthDate = `${year}-${monthText}-01`;
    try {
      const result = await performSyncSingleMonth({ date: monthDate, source: `${source}:yearly` });
      monthResults.push({
        yearMonth: `${year}-${monthText}`,
        success: result.success === true,
        skipped: result.skipped === true,
        partialSuccess: result.partialSuccess === true,
        primarySavedCount: result.primarySavedCount || 0,
        mirrorSavedCount: result.mirrorSavedCount || 0,
        mirrorErrors: result.mirrorErrors || [],
        mirrorFolder: result.mirrorFolder || null,
        code: result.code || null,
        files: Array.isArray(result.files) ? result.files : [],
        message: result.message || null
      });
    } catch (error) {
      monthResults.push({
        yearMonth: `${year}-${monthText}`,
        success: false,
        skipped: false,
        code: error?.code || null,
        message: error?.message || 'Lỗi xuất Excel không xác định',
        error: error?.message || 'Lỗi xuất Excel không xác định',
        files: []
      });
      await writeLog('ERROR', 'YEARLY_APPROVED_EXPORT_MONTH_FAILED', {
        year, yearMonth: `${year}-${monthText}`, source, ...normalizeError(error)
      });
    }
  }

  const exportedMonths = monthResults.filter((item) => !item.skipped && item.files.length > 0);
  const skippedMonths = monthResults.filter((item) => item.skipped);
  const failedMonths = monthResults.filter((item) => !item.success && !item.skipped);
  const files = monthResults.flatMap((item) => item.files.map((file) => ({
    ...file, yearMonth: item.yearMonth
  })));
  const hasExportedData = exportedMonths.some(item => item.primarySavedCount > 0 || item.mirrorSavedCount > 0);
  const success = hasExportedData && failedMonths.length === 0 &&
    exportedMonths.every((item) => item.success);
  const describeMonth = item => `${item.yearMonth}: ${item.code ? '[' + item.code + '] ' : ''}${item.message || item.error || 'Không có chi tiết lỗi'}`;
  const detail = [`Tháng thành công: ${monthResults.filter(item => item.success && !item.skipped).map(item => item.yearMonth).join(', ') || 'Không có'}`, `Tháng trống: ${skippedMonths.map(item => item.yearMonth).join(', ') || 'Không có'}`, ...failedMonths.map(describeMonth)].join('\n');
  const result = {
    monthsRequested: monthResults.length,
    successfulMonthCount: monthResults.filter(item => item.success && !item.skipped).length,
    failedMonthCount: failedMonths.length,
    skippedMonthCount: skippedMonths.length,
    failedMonths: failedMonths.map(item => item.yearMonth),
    detail,
    success,
    partialSuccess: hasExportedData && failedMonths.length > 0,
    skipped: !hasExportedData && failedMonths.length === 0,
    code: !hasExportedData && failedMonths.length === 0 ? 'NO_APPROVED_DATA_FOR_YEAR' : undefined,
    message: success
      ? `Đã cập nhật báo cáo approved năm ${year}: ${exportedMonths.length} tháng có dữ liệu; bỏ qua ${skippedMonths.length} tháng trống.`
      : hasExportedData
        ? `Đã xuất một phần báo cáo năm ${year}; có ${failedMonths.length} tháng lỗi (${failedMonths.map(item => item.yearMonth).join(', ')}).\n${detail}`
        : failedMonths.length
          ? `Không thể xuất báo cáo năm ${year}; có ${failedMonths.length} tháng lỗi (${failedMonths.map(item => item.yearMonth).join(', ')}).\n${detail}`
          : `Năm ${year} chưa có báo cáo approved để xuất.`,
    date,
    year,
    files,
    months: monthResults.map(({ files: _files, ...item }) => item),
    rootFolder: root,
    savedAt: new Date().toISOString(),
    elapsedMs: Date.now() - startedAt,
    excelEngine: 'desktop-local',
    backendRole: 'approved-data-only'
  };
  await writeLog(success ? 'INFO' : 'WARN', 'YEARLY_APPROVED_EXPORT_FINISH', {
    year, source, success, exportedMonthCount: exportedMonths.length,
    skippedMonthCount: skippedMonths.length, failedMonthCount: failedMonths.length,
    fileCount: files.length
  });
  return result;
}

async function syncAllProcessExcel({ date, source = 'manual', token: requestedToken = '', scope = 'year', processCodes = null, months = null, expectedRoot = null } = {}) {
  assertDate(date);
  const token = await waitForUsableRendererToken(requestedToken, 8_000);
  if (!token) throw new Error('Chưa đăng nhập hoặc thiếu token.');
  const automatic = source === 'automatic' || source === 'automatic-retry';
  if (automatic && (syncRunning || excelDbSyncRunning || queuedManualSyncCount > 0)) {
    return { skipped: true, reason: 'busy', success: false };
  }
  if (!automatic) {
    while (syncRunning || excelDbSyncRunning || automaticSyncRunning) {
      if (quitting) throw new Error('Ứng dụng đang đóng, không thể tiếp tục cập nhật Excel.');
      await wait(250);
    }
  }
  if (quitting) throw new Error('Ứng dụng đang đóng, không thể tiếp tục cập nhật Excel.');
  syncRunning = true;
  currentToken = token;
  try {
    await writeLog('INFO', 'EXCEL_SYNC_LOCK_ACQUIRED', { date, source, queuedManualSyncCount });
    return await (scope === 'month' ? performSyncSingleMonth({ date, source, processCodes }) : performSync({ date, source, months, expectedRoot }));
  } finally {
    syncRunning = false;
    await writeLog('INFO', 'EXCEL_SYNC_LOCK_RELEASED', { date, source, queuedManualSyncCount });
  }
}

function enqueueManualExcelSync(request) {
  const queuedAt = Date.now();
  queuedManualSyncCount += 1;
  const queuePosition = queuedManualSyncCount;

  const task = manualSyncTail.then(async () => {
    try {
      await writeLog('INFO', 'MANUAL_EXCEL_SYNC_DEQUEUED', {
        date: request.date,
        queuePosition,
        waitedMs: Date.now() - queuedAt,
        remaining: Math.max(0, queuedManualSyncCount - 1)
      });
      if (quitting) throw new Error('Ứng dụng đang đóng, không thể tiếp tục cập nhật Excel.');
      return await syncAllProcessExcel(request);
    } finally {
      queuedManualSyncCount = Math.max(0, queuedManualSyncCount - 1);
    }
  });

  manualSyncTail = task.catch(() => undefined);
  return task;
}

function sendRenderer(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  mainWindow.webContents.send(channel, payload);
}

async function runAutomaticSync() {
  if (!currentToken || quitting || automaticSyncRunning) return;
  if (Date.now() - lastSuccessfulSyncAt < SYNC_INTERVAL_MS - 5_000) return;
  if (syncRunning || excelDbSyncRunning || queuedManualSyncCount > 0) {
    await writeLog('INFO', 'AUTO_EXCEL_SYNC_SKIPPED_BUSY', {
      syncRunning,
      queuedManualSyncCount
    });
    return;
  }
  automaticSyncRunning = true;
  try {
    const pending = await readRetryMonths().catch(async error => {
      await writeLog('WARN', 'EXCEL_RETRY_JOURNAL_FAILED', normalizeError(error));
      return [];
    });
    const retryMonth = retryTurn && pending.length
      ? (pending.find(month => month > lastRetryMonth) || pending[0]) : null;
    retryTurn = !retryTurn;
    if (retryMonth) lastRetryMonth = retryMonth;
    const result = await syncAllProcessExcel(retryMonth
      ? { date: retryMonth + '-01', source: 'automatic-retry', scope: 'month' }
      : { date: getDateParts().date, source: 'automatic', scope: 'month' });
    if (result?.success) lastSuccessfulSyncAt = Date.now();
    sendRenderer('ktc-excel-sync-result', result);
  } catch (error) {
    await writeLog('ERROR', 'AUTO_SYNC_FAILED', normalizeError(error));
    sendRenderer('ktc-excel-sync-error', { message: error.message });
  } finally {
    automaticSyncRunning = false;
  }
}

function stopAutomaticSync() {
  if (syncTimer) clearInterval(syncTimer);
  syncTimer = null;
}

function configureAutomaticSync(token) {
  currentToken = normalizeAccessToken(token);
  stopAutomaticSync();
  if (!isUsableAccessToken(currentToken) || !AUTO_EXCEL_SYNC_ENABLED || quitting) return;
  syncTimer = setInterval(() => void runAutomaticSync(), SYNC_INTERVAL_MS);
  syncTimer.unref?.();
}

const FRONTEND_INDEX = path.join(__dirname, '..', 'frontend', 'dist', 'index.html');
const OFFLINE_INDEX = path.join(__dirname, '..', 'assets', 'offline.html');
const TRUSTED_RENDERER_FILES = [FRONTEND_INDEX, OFFLINE_INDEX];

function isAllowedNavigation(targetUrl) {
  return isTrustedRendererNavigation(targetUrl, TRUSTED_RENDERER_FILES);
}


async function readRendererAccessToken() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return '';

  const pending = mainWindow.webContents.executeJavaScript(
    `(() => {
      try {
        // The hosted Cloudflare frontend uses sessionStorage for accessToken.
        // In Electron remote-profile mode localStorage is deliberately cleared.
        const keys = ['accessToken', 'access_token', 'token'];
        for (const storage of [sessionStorage, localStorage]) {
          for (const key of keys) {
            const value = storage.getItem(key);
            if (typeof value === 'string' && value.trim()) return value.trim();
          }
          const authValue = storage.getItem('auth');
          if (!authValue) continue;
          try {
            const auth = JSON.parse(authValue);
            const nested = auth?.accessToken || auth?.access_token || auth?.token || '';
            if (typeof nested === 'string' && nested.trim()) return nested.trim();
          } catch {
            // Invalid legacy auth JSON is not a token; continue lookup.
          }
        }
        return '';
      } catch {
        return '';
      }
    })()`,
    true
  );
  let timer;
  try {
    const token = await Promise.race([
      pending,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('Renderer token read timed out'), { code: 'RENDERER_TOKEN_TIMEOUT' })), 2000);
      })
    ]);
    return normalizeAccessToken(token);
  } finally {
    clearTimeout(timer);
  }
}

async function resolveDesktopToken(candidateToken) {
  // Renderer là nguồn ưu tiên vì frontend cập nhật localStorage ngay sau /auth/refresh.
  const supplied = normalizeAccessToken(candidateToken);
  if (isUsableAccessToken(supplied)) return supplied;

  // Renderer navigation, reload or an offline page can make executeJavaScript
  // reject. Keep the last valid token available rather than failing IPC.
  let rendererToken = '';
  try {
    rendererToken = await readRendererAccessToken();
  } catch (error) {
    await writeLog('WARN', 'RENDERER_TOKEN_READ_FAILED', normalizeError(error));
  }
  if (isUsableAccessToken(rendererToken)) return normalizeAccessToken(rendererToken);

  const cached = normalizeAccessToken(currentToken);
  if (isUsableAccessToken(cached)) return cached;
  return '';
}

async function waitForUsableRendererToken(candidateToken = '', timeoutMs = 8_000, options = {}) {
  const supplied = normalizeAccessToken(candidateToken);
  const previous = options.previousToken ? normalizeAccessToken(options.previousToken) : '';
  // Manual IPC requests carry the currently authenticated frontend token.
  // Use it immediately instead of polling the renderer for eight seconds.
  if (!previous && isUsableAccessToken(supplied)) return supplied;
  const deadline = Date.now() + timeoutMs;
  do {
    if (quitting || Date.now() >= deadline) break;
    const token = await resolveDesktopToken('');
    if (token && token !== previous && isUsableAccessToken(token)) return token;
    if (Date.now() >= deadline) break;
    await wait(Math.min(250, Math.max(0, deadline - Date.now())));
  } while (true);
  if (quitting) return '';
  const fallback = normalizeAccessToken(currentToken);
  return fallback && fallback !== previous && isUsableAccessToken(fallback) ? fallback : '';
}

async function authenticatedFetch(url, options = {}) {
  const requestMethod = String(options.method || 'GET').toUpperCase();
  const retrySafe = isRetrySafeMethod(requestMethod);
  const execute = async (token) => fetchWithTimeout(url, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...(options.headers || {}),
      Authorization: `Bearer ${token}`
    }
  });

  let token = await waitForUsableRendererToken('', 8_000);
  if (!token) {
    throw new Error('Không tìm thấy phiên đăng nhập hợp lệ. Hãy chờ đăng nhập được làm mới rồi thử lại.');
  }
  currentToken = token;

  let lastError = null;
  for (let attempt = 1; attempt <= RETRY_COUNT; attempt += 1) {
    try {
      let response = await execute(token);
      if (response.status === 401) {
        await writeLog('WARN', 'AUTH_TOKEN_401_WAITING_FOR_REFRESH', { url, attempt });
        sendRenderer('ktc-auth-refresh-required', { reason: 'excel-request-401' });
        const refreshed = await waitForUsableRendererToken('', 10_000, { previousToken: token });
        if (retrySafe && refreshed && refreshed !== token) {
          token = refreshed;
          currentToken = refreshed;
          await writeLog('INFO', 'AUTH_TOKEN_REFRESHED_FOR_EXCEL', { url, attempt });
          // This unauthorized response is no longer needed; release its body before retry.
          await response.body?.cancel().catch(() => {});
          response = await execute(refreshed);
        }
      }

      const retryableStatus = retrySafe && [408, 425, 429, 500, 502, 503, 504].includes(response.status);
      if (!retryableStatus || attempt === RETRY_COUNT) return response;

      await response.body?.cancel().catch(() => {});
      await writeLog('WARN', 'API_RETRYABLE_RESPONSE', {
        url, status: response.status, attempt, maxAttempts: RETRY_COUNT
      });
      await wait(RETRY_DELAY_MS * attempt);
    } catch (error) {
      lastError = error;
      await writeLog('WARN', 'API_FETCH_RETRY', {
        url, attempt, maxAttempts: RETRY_COUNT, ...normalizeError(error)
      });
      if (!retrySafe || !['API_TIMEOUT', 'API_FETCH_FAILED'].includes(error?.code) || attempt === RETRY_COUNT) throw error;
      await wait(RETRY_DELAY_MS * attempt);
    }
  }
  throw lastError || new Error('Không thể kết nối backend KTC.');
}

let rendererTokenDiscoveryRunning = false;
async function discoverRendererToken() {
  if (rendererTokenDiscoveryRunning || quitting) return '';
  rendererTokenDiscoveryRunning = true;
  try {
    const normalized = await readRendererAccessToken();
    // An empty storage read is not proof of logout: the remote frontend may
    // be reloading or refreshing its auth state. Never erase a valid token
    // mid-export. Expiry is still enforced by isUsableAccessToken.
    if (!normalized && isUsableAccessToken(currentToken)) return currentToken;
    if (normalized !== currentToken) {
      configureAutomaticSync(normalized);
      await writeLog('INFO', normalized ? 'TOKEN_DISCOVERED_AUTO_SYNC_ENABLED' : 'TOKEN_REMOVED_AUTO_SYNC_DISABLED');
    }
    return normalized;
  } catch (error) {
    await writeLog('WARN', 'TOKEN_DISCOVERY_FAILED', normalizeError(error));
    return '';
  } finally {
    rendererTokenDiscoveryRunning = false;
  }
}

function startTokenDiscovery() {
  if (tokenDiscoveryTimer) clearInterval(tokenDiscoveryTimer);
  if (excelDbSyncTimer) clearInterval(excelDbSyncTimer);
  excelDbSyncTimer = null;
  void discoverRendererToken();
  // Avoid continuously executing JavaScript against the renderer while it is
  // loading or the user is interacting with the application.
  tokenDiscoveryTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) return;
    void discoverRendererToken();
  }, 15000);
  tokenDiscoveryTimer.unref?.();
}

function scheduleSyncAfterApprovedMutation(url, statusCode) {
  if (acceptance) return;
  if (statusCode < 200 || statusCode >= 300) return;
  const lower = String(url || '').toLowerCase();
  const changesApprovedData = lower.includes('/production-temp/approve')
    || lower.includes('/production/approve')
    || (lower.includes('/production/') && (lower.includes('/update') || lower.includes('/reports')));
  if (!changesApprovedData) return;
  const now = Date.now();
  if (now - lastApprovedMutationAt < 1500) return;
  lastApprovedMutationAt = now;
  void writeLog('INFO', 'APPROVED_MUTATION_AUTO_SYNC_SKIPPED', { url: lower });
}

function createWindow() {
  global.__KTC_STARTUP_MARK__?.('window_create_begin');
  const windowStart = process.hrtime.bigint();
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 620,
    // Show the window immediately so a slow remote frontend cannot leave the app invisible.
    show: true,
    backgroundColor: '#f3f6fb',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  mainWindow.once('ready-to-show', () => {
    global.__KTC_STARTUP_MARK__?.('window_ready_to_show');
    void writeLog('INFO', 'WINDOW_READY_TO_SHOW', {
      elapsedMs: Number((process.hrtime.bigint() - windowStart) / 1000000n),
      processUptimeMs: Math.round(process.uptime() * 1000)
    });
    mainWindow.maximize();
    mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedNavigation(url)) {
      void mainWindow.loadURL(url);
    } else if (!acceptance && isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url)) {
      event.preventDefault();
      if (!acceptance && isSafeExternalUrl(url)) void shell.openExternal(url);
    }
  });

  mainWindow.webContents.on('did-fail-load', async (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    await writeLog('ERROR', 'RENDERER_LOAD_FAILED', { errorCode, errorDescription, validatedURL });
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const safeDescription = String(errorDescription || 'Không thể kết nối tới hệ thống')
      .replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;' }[c] || c));
    const safeUrl = String(validatedURL || FRONTEND_INDEX)
      .replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;' }[c] || c));
    await writeLog('WARN', 'RENDERER_OFFLINE_PAGE', { safeDescription, safeUrl });
    if (acceptance) { global.__KTC_TASK18_MARK__?.('renderer-load-failed',new Error(safeDescription));app.exit(1); return; }
    await mainWindow.loadFile(OFFLINE_INDEX);
    mainWindow.show();
  });

  mainWindow.webContents.on('did-finish-load', () => {
    global.__KTC_STARTUP_MARK__?.('frontend_loaded');
    // Distinguish slow Windows portable extraction from frontend/network latency.
    void writeLog('INFO', 'FRONTEND_DID_FINISH_LOAD', {
      elapsedSinceWindowMs: Number((process.hrtime.bigint() - windowStart) / 1000000n),
      processUptimeMs: Math.round(process.uptime() * 1000)
    });
    if (!acceptance) startTokenDiscovery();
    if (acceptance?.runtimeTest && !global.__KTC_TASK18_RUNTIME_STARTED__) {
      global.__KTC_TASK18_RUNTIME_STARTED__=true;
      global.__KTC_TASK18_MARK__?.('runtime-enter');
      Promise.resolve().then(()=>require('../scripts/task18/runtime-electron.cjs').run({window:mainWindow,acceptance,app})).catch(error=>{global.__KTC_TASK18_MARK__?.('runtime-failed',error);app.exit(1);});
    }
  });

  mainWindow.webContents.session.webRequest.onCompleted({ urls: [`${API_BASE_URL}/*`] }, (details) => {
    scheduleSyncAfterApprovedMutation(details.url, details.statusCode);
  });

  global.__KTC_STARTUP_MARK__?.('window_created');
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    void writeLog('ERROR', 'RENDER_PROCESS_GONE', details);
  });
  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    void writeLog(level >= 3 ? 'ERROR' : 'INFO', 'RENDERER', { message, line, sourceId });
  });
  mainWindow.on('closed', () => {
    if (tokenDiscoveryTimer) clearInterval(tokenDiscoveryTimer);
    tokenDiscoveryTimer = null;
    mainWindow = null;
  });

  void (acceptance ? mainWindow.loadURL(API_BASE_URL.slice(0,-4)+'/') : mainWindow.loadFile(FRONTEND_INDEX)).catch(async (error) => {
    await writeLog('ERROR', 'LOAD_FILE_FAILED', { frontendIndex: FRONTEND_INDEX, ...normalizeError(error) });
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });
}

ipcMain.on('ktc-network-online', (event) => {
  if (!isTrustedIpcSender(event, TRUSTED_RENDERER_FILES) || event.sender !== mainWindow?.webContents) return;
  void writeLog('INFO', 'NETWORK_ONLINE_AUTO_SYNC_SKIPPED');
});

async function handleManualExcelSync(payload) {
  if (payload != null && (typeof payload !== 'object' || Array.isArray(payload))) throw new Error('Yêu cầu đồng bộ Excel không hợp lệ.');
  const request = payload || {};
  if (request.scope != null && !['month', 'year'].includes(request.scope)) throw new Error('Phạm vi đồng bộ Excel không hợp lệ.');
  if (request.date != null && typeof request.date !== 'string') throw new Error('Ngày đồng bộ Excel không hợp lệ.');
  if (request.token != null && typeof request.token !== 'string') throw new Error('Phiên đăng nhập không hợp lệ.');
  const date = request.date || getDateParts().date;
  const validCodes = Object.keys(getProcessSheets());
  const requested = request.processCodes;
  if (requested != null && (!Array.isArray(requested) || !requested.length || requested.some(code => typeof code !== 'string' || !validCodes.includes(code)))) throw new Error('Công đoạn Excel không hợp lệ.');
  const selected = requested == null ? null : [...new Set(requested)];
  const processCodes = selected && selected.length < validCodes.length ? selected : null;
  const scope = processCodes || request.scope === 'month' ? 'month' : 'year';
  assertDate(date);
  const months = request.months == null ? null : request.months;
  if (months !== null && (scope !== 'year' || !Array.isArray(months) || !months.length || months.length > 12 || months.some(month => typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month.slice(0,4) !== date.slice(0,4)) || new Set(months).size !== months.length || typeof request.expectedRoot !== 'string' || !request.expectedRoot)) throw new Error('Danh sách tháng xuất lại không hợp lệ.');
  const expectedRoot = months ? request.expectedRoot : null;
  const startedAt = Date.now();
  const requestId = randomUUID();
  const measurement = { requestId, date, scope, processCodes: processCodes || null };
  await writeLog('INFO', 'MANUAL_EXCEL_SYNC_REQUESTED', measurement);
  try {
    const token = await waitForUsableRendererToken(request.token || '', 8_000);
    if (!token) {
      throw new Error('Chưa tìm thấy phiên đăng nhập. Hãy đăng xuất, đăng nhập lại rồi thử cập nhật Excel.');
    }
    await writeLog('INFO', 'MANUAL_EXCEL_TOKEN_RESOLVED', { date });
    const result = await enqueueManualExcelSync({ date, source: 'manual', token, scope, processCodes, months, expectedRoot });
    await writeLog(result?.success ? 'INFO' : 'WARN', 'MANUAL_EXCEL_SYNC_FINISHED', {
      ...measurement,
      success: Boolean(result?.success),
      primarySavedCount: result?.primarySavedCount ?? null,
      mirrorSavedCount: result?.mirrorSavedCount ?? null,
      mirrorErrorCount: Array.isArray(result?.mirrorErrors) ? result.mirrorErrors.length : null,
      skipped: Boolean(result?.skipped),
      code: result?.code || null,
      elapsedMs: Date.now() - startedAt
    });
    return result;
  } catch (error) {
    await writeLog('ERROR', 'MANUAL_EXCEL_SYNC_FAILED', {
      ...measurement,
      elapsedMs: Date.now() - startedAt,
      ...normalizeError(error)
    });
    throw error;
  }
}


async function handlePreviewExcelDbSync(payload = {}) {
  const token = await waitForUsableRendererToken(payload.token || '', 8_000);
  if (!token) throw new Error('Chưa tìm thấy phiên đăng nhập. Hãy đăng nhập lại rồi thử.');
  currentToken = token;
  const yearMonth = /^\d{4}-\d{2}$/.test(String(payload.yearMonth || '')) ? String(payload.yearMonth) : '';
  monthlyImportSnapshot = null;
  const result = await previewEditedExcelFilesToDb({ yearMonth });
  if (result.readErrors.length) throw new Error('Không đọc được đầy đủ workbook. Hãy đóng Excel và xem trước lại.');
  monthlyImportSnapshot = { token, yearMonth, changes: result.changes, hash: createHash('sha256').update(JSON.stringify(result.changes)).digest('hex') };
  await writeLog('INFO', 'MANUAL_EXCEL_DB_PREVIEW', { yearMonth, detected: result.detected });
  return result;
}

async function handleApplyExcelDbSync(payload = {}) {
  const token = await waitForUsableRendererToken(payload.token || '', 8_000);
  if (!token) throw new Error('Chưa tìm thấy phiên đăng nhập. Hãy đăng nhập lại rồi thử.');
  currentToken = token;
  const yearMonth = /^\d{4}-\d{2}$/.test(String(payload.yearMonth || '')) ? String(payload.yearMonth) : '';
  const snapshot = monthlyImportSnapshot;
  monthlyImportSnapshot = null;
  if (!snapshot || snapshot.token !== token || snapshot.yearMonth !== yearMonth) throw new Error('Hãy xem trước dữ liệu trước khi nhập.');
  const result = await syncEditedExcelFilesToDb({ source: 'manual-db-sync', yearMonth, snapshot });
  // Never rebuild over the source workbook while unapplied edits remain.
  const months = result.detected > 0 && result.succeeded === result.detected && !result.failed && !result.forbidden && !result.skipped && Array.isArray(result.changedMonths) ? result.changedMonths : [];
  for (const month of months) {
    if (yearMonth && month !== yearMonth) continue;
    await enqueueManualExcelSync({ date: `${month}-01`, scope: 'month', source: 'excel-db-rebuild', token }).catch((error) =>
      writeLog('ERROR', 'EXCEL_DB_REBUILD_FAILED', { yearMonth: month, ...normalizeError(error) })
    );
  }
  await writeLog(result.failed ? 'WARN' : 'INFO', 'MANUAL_EXCEL_DB_APPLY_FINISHED', {
    yearMonth, detected: result.detected, succeeded: result.succeeded, failed: result.failed
  });
  return result;
}


async function handlePreviewReportImport(payload = {}) {
  const token = await waitForUsableRendererToken(payload.token || '', 8_000);
  if (!token) throw new Error('Chưa tìm thấy phiên đăng nhập. Hãy đăng nhập lại rồi thử.');
  currentToken = token;
  const picked = acceptance?.runtimeTest ? {canceled:false,filePaths:[acceptance.takeImport()]} : await dialog.showOpenDialog(mainWindow, {
    ...(acceptance ? {defaultPath:acceptance.dirs.imports} : {}),
    title: 'Import báo cáo Excel vào KTC',
    properties: ['openFile'],
    filters: [{ name: 'Excel', extensions: ['xlsx'] }]
  });
  if (picked.canceled || !picked.filePaths?.[0]) return { canceled: true, detected: 0, changes: [] };
  const filePath = path.resolve(picked.filePaths[0]);
  if (acceptance) acceptance.assertPath(filePath);
  const stat = await fs.stat(filePath);
  assertImportFileSize(stat);
  reportImportSnapshot = null;
  const beforeHash = createHash('sha256').update(await fs.readFile(filePath)).digest('hex');
  const parsed = await readExcelChanges(filePath, { readOnly: true });
  if (beforeHash !== createHash('sha256').update(await fs.readFile(filePath)).digest('hex')) throw new Error('Excel đã thay đổi trong lúc xem trước. Hãy chọn lại file.');
  if (!parsed?.managed) {
    const error = new Error('File này không phải workbook KTC có metadata đồng bộ. Hãy dùng file được xuất từ KTC hoặc template import KTC.');
    error.code = 'KTC_IMPORT_UNMANAGED_WORKBOOK';
    throw error;
  }
  const changes = Array.isArray(parsed.changes) ? parsed.changes : [];
  const creates = changes.reduce((count, item) => count + (item?.create === true ? 1 : 0), 0);
  const updates = changes.length - creates;
  reportImportPreviewGuard.remember(filePath);
  reportImportSnapshot = { filePath, hash: beforeHash, token, changesHash: createHash('sha256').update(JSON.stringify(changes)).digest('hex') };
  await writeLog('INFO', 'REPORT_IMPORT_PREVIEW', {
    filePath,
    yearMonth: parsed.yearMonth || null,
    detected: changes.length,
    creates,
    updates
  });
  return {
    canceled: false,
    filePath,
    fileName: path.basename(filePath),
    yearMonth: parsed.yearMonth || null,
    detected: changes.length,
    creates,
    updates,
    changes
  };
}

async function handleApplyReportImport(payload = {}) {
  const token = await waitForUsableRendererToken(payload.token || '', 8_000);
  if (!token) throw new Error('Chưa tìm thấy phiên đăng nhập. Hãy đăng nhập lại rồi thử.');
  currentToken = token;
  const filePath = reportImportPreviewGuard.assertAllowed(payload.filePath);
  if (acceptance) acceptance.assertPath(filePath);
  if (!filePath.toLowerCase().endsWith('.xlsx') || !fsSync.existsSync(filePath)) throw new Error('File import không còn tồn tại.');
  const stat = await fs.stat(filePath);
  assertImportFileSize(stat);
  const snapshot = reportImportSnapshot;
  if (!snapshot || snapshot.filePath !== filePath || snapshot.token !== token) throw new Error('Phiên xem trước không còn hợp lệ. Hãy xem trước lại.');
  if (excelDbSyncRunning || syncRunning) throw new Error('Đang đồng bộ Excel. Hãy thử lại sau.');
  excelDbSyncRunning = true;
  let ownsImportLock = true;
  try {
  if (snapshot.hash !== createHash('sha256').update(await fs.readFile(filePath)).digest('hex')) throw new Error('Excel đã thay đổi sau khi xem trước. Hãy xem trước lại.');
  const parsed = await readExcelChanges(filePath, { readOnly: true });
  if (!parsed?.managed) throw new Error('File import không còn đúng contract KTC. Hãy xuất lại file từ DB trước.');
  const changes = Array.isArray(parsed.changes) ? parsed.changes : [];
  if (snapshot.hash !== createHash('sha256').update(await fs.readFile(filePath)).digest('hex') || snapshot.changesHash !== createHash('sha256').update(JSON.stringify(changes)).digest('hex')) throw new Error('Nội dung nhập không còn khớp bản xem trước.');
  reportImportSnapshot = null;
  if (await hasImportReceipt(filePath, snapshot.hash)) throw new Error('Workbook này đã được nhập thành công. Hãy cập nhật Excel từ hệ thống trước khi nhập lại.');
  if (!changes.length) return { detected: 0, succeeded: 0, failed: 0, filePath, yearMonth: parsed.yearMonth || null };
  let succeeded = 0;
  let failed = 0;
  const results = [];
  for (let index = 0; index < changes.length; index += 100) {
    const chunk = changes.slice(index, index + 100).map(change => ({
      ...change,
      source: { ...(change.source || {}), file: path.basename(filePath), import_center: true }
    }));
    try {
      const result = await postExcelChanges(chunk);
      if (Array.isArray(result.results)) results.push(...result.results);
      succeeded += result.succeeded;
      failed += result.failed;
      if (result.failed > 0) {
        failed += changes.length - index - chunk.length;
        break;
      }
    } catch (error) {
      failed += changes.length - index;
      await writeLog('ERROR', 'REPORT_IMPORT_BATCH_FAILED', { filePath, index, ...normalizeError(error) });
      break;
    }
  }
  if (failed === 0 && succeeded === changes.length) {
    excelDbSyncState.set(filePath, { mtimeMs: stat.mtimeMs, appliedHash: snapshot.hash, versions: new Map() });
    await saveImportReceipt(filePath, snapshot.hash);
  }
  excelDbSyncRunning = false;
  ownsImportLock = false;
  if (failed === 0 && succeeded === changes.length && parsed.yearMonth && /^\d{4}-\d{2}$/.test(parsed.yearMonth)) {
    await enqueueManualExcelSync({ date: `${parsed.yearMonth}-01`, scope: 'month', source: 'report-import-rebuild', token }).catch((error) =>
      writeLog('ERROR', 'REPORT_IMPORT_REBUILD_FAILED', { yearMonth: parsed.yearMonth, ...normalizeError(error) })
    );
  }
  if (failed === 0 && succeeded === changes.length) reportImportPreviewGuard.consume(filePath);
  await writeLog(failed ? 'WARN' : 'INFO', 'REPORT_IMPORT_APPLY', {
    filePath,
    yearMonth: parsed.yearMonth || null,
    detected: changes.length,
    succeeded,
    failed
  });
  return { detected: changes.length, succeeded, failed, results, filePath, yearMonth: parsed.yearMonth || null };
  } finally { if (ownsImportLock) excelDbSyncRunning = false; }
}

function handleTrustedIpc(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (acceptance) { acceptance.assertTree(acceptance.dirs.exports); acceptance.assertDatabase(); }
    assertTrustedIpcSender(event, TRUSTED_RENDERER_FILES);
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      throw Object.assign(new Error('Cửa sổ Desktop không được phép.'), { code: 'KTC_IPC_FORBIDDEN' });
    }
    return handler(event, ...args);
  });
}

handleTrustedIpc('ktc-preview-excel-db-sync', (_event, payload) => handlePreviewExcelDbSync(payload));
handleTrustedIpc('ktc-preview-report-import', (_event, payload) => handlePreviewReportImport(payload));
handleTrustedIpc('ktc-apply-report-import', (_event, payload) => handleApplyReportImport(payload));
handleTrustedIpc('ktc-apply-excel-db-sync', (_event, payload) => handleApplyExcelDbSync(payload));
handleTrustedIpc('ktc-save-excel', (_event, payload) => handleManualExcelSync(payload));
handleTrustedIpc('ktc-sync-all-excel', (_event, payload) => handleManualExcelSync(payload));
handleTrustedIpc('ktc-configure-auto-sync', async (_event, token) => {
  const resolvedToken = await resolveDesktopToken(token);
  configureAutomaticSync(resolvedToken);
  return {
    success: true,
    enabled: Boolean(AUTO_EXCEL_SYNC_ENABLED && syncTimer && isUsableAccessToken(currentToken) && !quitting),
    intervalMinutes: SYNC_INTERVAL_MS / 60000,
    exportRoot: getExportRoot()
  };
});
handleTrustedIpc('ktc-open-export-folder', async (_event, date) => {
  const selected = date || getDateParts().date;
  assertDate(selected);
  const [year] = selected.split('-');
  const folder = path.join(getExportRoot(), year);
  await fs.mkdir(folder, { recursive: true });
  const error = await shell.openPath(folder);
  if (error) throw new Error(error);
  return folder;
});
handleTrustedIpc('ktc-get-export-folder', async (_event, date) => {
  const selected = date || getDateParts().date;
  assertDate(selected);
  const [year] = selected.split('-');
  const folder = path.join(getExportRoot(), year);
  await fs.mkdir(folder, { recursive: true });
  return folder;
});
handleTrustedIpc('ktc-open-log-folder', async () => {
  const folder = path.join(app.getPath('userData'), 'logs');
  await fs.mkdir(folder, { recursive: true });
  const error = await shell.openPath(folder);
  if (error) throw new Error(error);
  return folder;
});

ipcMain.on('ktc-frontend-painted', (event) => {
  // Only our own window may mark first paint; no renderer data is accepted.
  if (mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents && isTrustedIpcSender(event, TRUSTED_RENDERER_FILES)) {
    global.__KTC_STARTUP_MARK__?.('frontend_painted');
  }
});

handleTrustedIpc('ktc-startup-diagnostics', () => {
  // Immutable, restricted metadata: never return log contents or auth data.
  const diagnostics = global.__KTC_STARTUP_DIAGNOSTICS__ || {};
  return {
    schema: 1,
    startedAt: String(diagnostics.startedAt || ''),
    version: app.getVersion(),
    portable: Boolean(diagnostics.portable),
    bundledFrontend: Boolean(diagnostics.bundledFrontend),
    points: { ...(diagnostics.points || {}) },
    platform: process.platform,
    arch: process.arch
  };
});

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock || quitting) return;
  if (acceptance) {
    await session.defaultSession.setProxy({mode:'direct'});
    if(process.env.KTC_TASK18_REAL_UI==='1') session.defaultSession.webRequest.onBeforeSendHeaders({urls:['<all_urls>']},(details,callback)=>{
      try{const u=acceptance.assertUrl(details.url,false);callback({requestHeaders:u.pathname.startsWith('/api/')?{...details.requestHeaders,...acceptance.rendererHeaders(details.url)}:details.requestHeaders});}catch{callback({cancel:true});}
    });
    session.defaultSession.webRequest.onBeforeRequest({urls:['<all_urls>']},(details,callback)=>{
      try { acceptance.assertUrl(details.url,false); callback({cancel:false}); } catch { callback({cancel:true}); }
    });
  }
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  // Do not block window creation on disk/cache operations. The remote frontend
  // already requests fresh content with no-cache headers in launcher.cjs.
  createWindow();
  void writeLog('INFO', 'APP_READY', {
    version: app.getVersion(),
    // Never call getExportRoot() on the Electron UI startup path: it performs
    // synchronous SMB mkdir/access, potentially blocking the event loop for
    // tens of seconds on slow/offline company NAS connections.
    exportRootConfigured: process.env.KTC_EXPORT_ROOT || '',
    userData: app.getPath('userData'),
    api: API_BASE_URL
  });
  if (!acceptance) startExcelDbSyncWatcher();
  powerMonitor.on('resume', () => {
    void writeLog('INFO', 'SYSTEM_RESUME_AUTO_SYNC_SKIPPED');
  });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => {
  if (!hasSingleInstanceLock || quitting) return;
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
app.on('before-quit', (event) => {
  // Do not terminate while a workbook or import transaction is in flight.
  if (syncRunning || excelDbSyncRunning || automaticSyncRunning) {
    event.preventDefault();
    if (!quitting) {
      quitting = true;
      stopAutomaticSync();
      const drain = setInterval(() => {
        if (syncRunning || excelDbSyncRunning || automaticSyncRunning) return;
        clearInterval(drain);
        app.quit();
      }, 250);
    }
    return;
  }
  quitting = true;
  if (tokenDiscoveryTimer) clearInterval(tokenDiscoveryTimer);
  if (excelDbSyncTimer) clearInterval(excelDbSyncTimer);
  excelDbSyncTimer = null;
  tokenDiscoveryTimer = null;
  currentToken = '';
  excelSnapshotCache.clear();
  stopAutomaticSync();
});
