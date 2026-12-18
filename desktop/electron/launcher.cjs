const { app, ipcMain, dialog, session, net } = require('electron');
let acceptanceMark=null;
async function boot() {
const acceptanceModule = require('./task18Acceptance.cjs');
const packageMetadata = require('../package.json');
acceptanceMark=require('./task18StartupEvidence.cjs').create(packageMetadata,process.env,app.isPackaged);
if(acceptanceMark){global.__KTC_TASK18_MARK__=acceptanceMark;acceptanceMark('launcher-enter');process.on('uncaughtExceptionMonitor',error=>acceptanceMark('uncaught',error));process.on('unhandledRejection',error=>acceptanceMark('unhandled',error));}
const restart=process.env.KTC_TASK18_SOURCE_RESTART?.split(':');
const acceptance = acceptanceModule.requested(packageMetadata, process.env, app.isPackaged) ? acceptanceModule.activate(packageMetadata.ktcTask18Package === true ? {persistent:true,kind:process.env.PORTABLE_EXECUTABLE_FILE?'portable':'setup',session:process.env.KTC_TASK18_SESSION,schema:packageMetadata.ktcTask18Schema,phase:process.env.KTC_TASK18_PHASE} : restart ? {persistent:true,kind:'source',session:restart[0],phase:restart[1],sourceRestart:true} : undefined) : null;
acceptanceMark?.('profile-activated');
let acceptanceDeployment;
if (acceptance) {
  for (const [name, dir] of Object.entries({userData:acceptance.dirs.UserData,sessionData:acceptance.dirs.UserData,cache:acceptance.dirs.Cache,logs:acceptance.dirs.logs,crashDumps:acceptance.dirs.crashDumps,temp:acceptance.dirs.temp})) app.setPath(name,dir);
  app.commandLine.appendSwitch('disable-background-networking');
  app.commandLine.appendSwitch('disable-component-update');
  app.commandLine.appendSwitch('no-proxy-server');
  app.on('will-quit',()=>{void acceptance.close();});
  acceptanceMark?.('paths-ready');
  acceptanceDeployment = await acceptance.listen();
  acceptanceMark?.('api-ready');
}
const startupClock = process.hrtime.bigint();
const startupElapsedMs = () => Number((process.hrtime.bigint() - startupClock) / 1000000n);
const startupDiagnostics = {
  schema: 1,
  startedAt: new Date().toISOString(),
  points: { process_start: 0 },
  portable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE),
  // No machine identifiers, environment variables, tokens or paths.
  bundledFrontend: false
};
global.__KTC_STARTUP_DIAGNOSTICS__ = startupDiagnostics;
global.__KTC_STARTUP_MARK__ = (point) => {
  if (/^[a-z_]{3,40}$/.test(String(point)) && startupDiagnostics.points[point] === undefined) {
    startupDiagnostics.points[point] = startupElapsedMs();
  }
};

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const { NAS_EXPORT_ROOT, LOCAL_FALLBACK_EXPORT_ROOT } = require('./excelPaths.cjs');
const DEFAULT_EXPORT_ROOT = LOCAL_FALLBACK_EXPORT_ROOT;
// Set the persistent data path before any config or launcher log path is resolved.
const { getDesktopDataRoot } = require('./platformPaths.cjs');
// Electron requires the target directory to exist, including on a clean PC.
const persistentUserData = path.join(getDesktopDataRoot(), 'UserData');
fs.mkdirSync(persistentUserData, { recursive: true });
app.setPath('userData', persistentUserData);
if (!acceptance) {
  app.setPath('sessionData', persistentUserData);
  const cacheRoot = path.join(getDesktopDataRoot(), 'Cache');
  fs.mkdirSync(cacheRoot, { recursive: true });
  app.setPath('cache', cacheRoot);
}
const CONFIG_FILE = path.join(app.getPath('userData'), 'excel-export-config.json');
const DESKTOP_ICON = path.join(__dirname, '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

if (process.platform === 'win32') {
  app.setAppUserModelId(acceptance ? 'vn.ktc.productioncontrol.task18' :
    packageMetadata.ktcDeploymentEnvironment === 'test' && !packageMetadata.ktcStoreDistribution
      ? 'vn.ktc.productioncontrol.test' : 'vn.ktc.productioncontrol');
}

// The packaged metadata selects the environment. The default package metadata
// is TEST; the production electron-builder profile overrides it explicitly.
const { resolveDesktopDeploymentProfile } = require('./deploymentProfile.cjs');
const desktopPackage = require('../package.json');
const desktopDeployment = acceptanceDeployment || resolveDesktopDeploymentProfile(
  desktopPackage.ktcDeploymentEnvironment || process.env.KTC_DESKTOP_ENV || 'test'
);
const FRONTEND_URL = desktopDeployment.frontendUrl;
process.env.KTC_API_URL = desktopDeployment.apiUrl;
process.env.KTC_WEB_ORIGIN = FRONTEND_URL;

const bundledFrontendEnabled = desktopPackage.ktcBundledFrontend === true;
startupDiagnostics.bundledFrontend = bundledFrontendEnabled;
if (bundledFrontendEnabled && desktopDeployment.environment !== 'test') {
  throw new Error('Bundled frontend is restricted to TEST until production validation is complete');
}

let launcherLogWriter = null;
function writeLauncherLog(level, event, payload = {}) {
  try {
    const userData = app.getPath('userData');
    const logPath = path.join(userData, 'desktop-launcher.log');
    const line = JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      event,
      ...payload,
    }) + '\n';
    launcherLogWriter = (launcherLogWriter || Promise.resolve())
      .then(() => fsp.mkdir(userData, { recursive: true }))
      .then(() => fsp.appendFile(logPath, line, 'utf8'))
      .catch(() => {});
    return launcherLogWriter;
  } catch (_) {
    return Promise.resolve();
  }
}

// Observe fatal startup failures without replacing Node's default crash behavior.
// Never log environment variables, renderer storage, auth tokens or full URLs.
// Per-launch marker: distinguishes first start from subsequent restarts in the append-only log.
void writeLauncherLog('INFO', 'STARTUP_PROCESS_BEGIN', { elapsedMs: startupElapsedMs(), portable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE), bundledFrontend: bundledFrontendEnabled });

function safeCrashSummary(reason) {
  const error = reason instanceof Error ? reason : new Error(String(reason));
  const sanitize = (value) => String(value || '').replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [REDACTED]').replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED_JWT]')
    .replace(/(authorization|bearer|token|password|cookie|secret)\\s*[:=]\\s*[^\\s,;]+/gi, '$1=[REDACTED]')
    .slice(0, 1500);
  return { name: sanitize(error.name), message: sanitize(error.message), code: sanitize(error.code || '') };
}

process.on('uncaughtExceptionMonitor', (error, origin) => {
  void writeLauncherLog('ERROR', 'MAIN_UNCAUGHT_EXCEPTION', {
    origin: String(origin || ''), ...safeCrashSummary(error)
  });
});
process.on('unhandledRejection', (reason) => {
  void writeLauncherLog('ERROR', 'MAIN_UNHANDLED_REJECTION', safeCrashSummary(reason));
});
app.on('child-process-gone', (_event, details) => {
  void writeLauncherLog('ERROR', 'ELECTRON_CHILD_PROCESS_GONE', {
    type: String(details?.type || ''), reason: String(details?.reason || ''),
    exitCode: Number(details?.exitCode || 0)
  });
});

app.on('browser-window-created', (_event, window) => {
  try {
    if (process.platform === 'win32') window.setIcon(DESKTOP_ICON);
  } catch (_) {}

  // Load the frontend belonging to the packaged deployment profile.
  const originalWindowLoadFile = window.loadFile.bind(window);
  window.loadFile = async function loadRemoteProfileFrontend(filePath, ...args) {
    const resolved = path.resolve(String(filePath || ''));
    const fileName = path.basename(resolved).toLowerCase();
    if (fileName === 'index.html') {
      // Avoid delaying the first navigation for cache cleanup. The request
      // headers below still ask the remote frontend for fresh content.
      void writeLauncherLog('INFO', 'REMOTE_FE_NAVIGATION_START', { elapsedMs: startupElapsedMs() });
      await window.loadURL(FRONTEND_URL);
      return window;
    }
    return originalWindowLoadFile(filePath, ...args);
  };

  window.webContents.on('did-navigate', (_navigateEvent, url) => {
    if (url === FRONTEND_URL || url.startsWith(`${FRONTEND_URL}/`)) {
      void writeLauncherLog('INFO', 'REMOTE_FE_LOADED', { url, elapsedMs: startupElapsedMs() });
    }
  });

  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    if (validatedURL === FRONTEND_URL || validatedURL.startsWith(`${FRONTEND_URL}/`)) {
      void writeLauncherLog('ERROR', 'REMOTE_FE_LOAD_FAILED', {
        errorCode,
        errorDescription,
        validatedURL,
        elapsedMs: startupElapsedMs(),
      });
    }
  });
});

// v5 is the single active GC Excel contract. Older contract patches are no longer loaded.
acceptanceMark?.('patch-v5');
require('./excelExportContractPatch.v5.cjs');
void writeLauncherLog('INFO', 'STARTUP_EXCEL_PATCH_V5_READY', { elapsedMs: startupElapsedMs() });
// Compact one-sheet GC template is layered after v5 and remains DB-first.
acceptanceMark?.('patch-compact');
require('./compactGcExcelPatch.cjs');
// v6 replaces the legacy split/monthly layout with the worker-report template.
acceptanceMark?.('patch-v6');
require('./excelExportContractPatch.v6.cjs');
global.__KTC_STARTUP_MARK__('excel_patches_ready');
void writeLauncherLog('INFO', 'STARTUP_EXCEL_PATCHES_READY', { elapsedMs: startupElapsedMs() });

function normalizeExportRoot(value) {
  if (acceptance) {
    if (value && path.resolve(value) !== acceptance.dirs.exports) throw new Error('TASK18 export root is fixed');
    acceptance.assertTree(acceptance.dirs.exports); return acceptance.dirs.exports;
  }
  // Store TEST must use its isolated default export root during acceptance.
  if (desktopPackage.ktcStoreDistribution === true) return DEFAULT_EXPORT_ROOT;
  const raw = String(value || '').trim();
  if (!raw) return DEFAULT_EXPORT_ROOT;
  if (/^\\\\/.test(raw)) return raw.replace(/[\\/]+$/g, '');
  return path.resolve(raw);
}

function readConfiguredExportRoot() {
  if (acceptance) return normalizeExportRoot(acceptance.dirs.exports);
  try {
    if (!fs.existsSync(CONFIG_FILE)) return DEFAULT_EXPORT_ROOT;
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    const configured = String(parsed?.exportRoot || '').trim();
    if (!configured) return DEFAULT_EXPORT_ROOT;

    // Older builds used the relative alias for the NAS share.
    if (/^linh\s*tinh$/i.test(configured)) return desktopPackage.ktcStoreDistribution === true ? DEFAULT_EXPORT_ROOT : NAS_EXPORT_ROOT;

    return normalizeExportRoot(configured);
  } catch {
    return DEFAULT_EXPORT_ROOT;
  }
}

function resolveWritableExportRoot(configuredRoot) {
  if (acceptance) return {root:normalizeExportRoot(configuredRoot),fallback:false};
  const configured = normalizeExportRoot(configuredRoot);
  const isNas = /^\\\\/.test(configured);
  if (!isNas) return { root: configured, fallback: false };

  try {
    // mkdir/access is the actual availability check. A stale mapped/configured
    // NAS path must never block the Excel export when the machine is offline.
    fs.mkdirSync(configured, { recursive: true });
    fs.accessSync(configured, fs.constants.R_OK | fs.constants.W_OK);
    return { root: configured, fallback: false };
  } catch (error) {
    const localRoot = LOCAL_FALLBACK_EXPORT_ROOT;
    try {
      fs.mkdirSync(localRoot, { recursive: true });
      fs.accessSync(localRoot, fs.constants.R_OK | fs.constants.W_OK);
      return {
        root: localRoot,
        fallback: true,
        reason: error?.code || error?.message || 'NAS_UNAVAILABLE'
      };
    } catch (localError) {
      return {
        root: configured,
        fallback: false,
        reason: `NAS_UNAVAILABLE_LOCAL_FALLBACK_FAILED:${localError?.code || localError?.message || 'UNKNOWN'}`
      };
    }
  }
}

async function saveConfiguredExportRoot(exportRoot) {
  const normalized = normalizeExportRoot(exportRoot);
  await fsp.mkdir(path.dirname(CONFIG_FILE), { recursive: true });
  await atomicWrite(CONFIG_FILE, JSON.stringify({ exportRoot: normalized }, null, 2));
  process.env.KTC_EXPORT_ROOT = normalized;
  return normalized;
}

function safeExportFileName(value, fallback) {
  const candidate = String(value || fallback)
    .replace(/[<>:\"/\\|?*\u0000-\u001F]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  // Windows device names are reserved even when followed by a file extension.
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(candidate)) return `_${candidate}`;
  return candidate || fallback;
}

function getBangkokDateParts(dateValue = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  const [year, month, day] = formatter.format(dateValue).split('-');
  return { year, month, day };
}

async function ensureCurrentMonthlyFolder() {
  // Re-resolve every time the folder is prepared so a NAS disconnect/reconnect
  // after app startup is handled without restarting the desktop app.
  const resolved = resolveWritableExportRoot(process.env.KTC_EXPORT_ROOT || readConfiguredExportRoot());
  const { year, month } = getBangkokDateParts();
  const yearFolder = path.join(resolved.root, year);
  const monthFolder = path.join(yearFolder, month);
  await fsp.mkdir(monthFolder, { recursive: true });
  await writeLauncherLog('INFO', 'EXCEL_MONTH_FOLDER_READY', {
    root: resolved.root,
    configuredRoot: process.env.KTC_EXPORT_ROOT,
    fallback: Boolean(resolved.fallback),
    reason: resolved.reason,
    yearFolder,
    monthFolder
  });
  if (resolved.fallback) {
    await writeLauncherLog('WARN', 'EXCEL_NAS_UNAVAILABLE_LOCAL_FALLBACK', {
      activeRoot: resolved.root,
      reason: resolved.reason,
    });
  }
  return monthFolder;
}

// Do not probe the NAS during Electron startup. A disconnected UNC path can
// block Windows for many seconds. Keep the configured path only; the actual
// writable-root resolution happens when Excel export/sync is requested.
process.env.KTC_EXPORT_ROOT = readConfiguredExportRoot();

const { assertTrustedIpcSender } = require('./securityPolicy.cjs');
const { BrowserWindow } = require('electron');
const { randomUUID } = require('node:crypto');
async function atomicWrite(target, content) {
  const temp = `${target}.${randomUUID()}.tmp`;
  try { await fsp.writeFile(temp, content, { encoding: 'utf8', flag: 'wx' }); await fsp.rename(temp, target); }
  finally { await fsp.rm(temp, { force: true }).catch(() => {}); }
}
const launcherTrustedFiles = [
  path.join(__dirname, '..', 'frontend', 'dist', 'index.html'),
  path.join(__dirname, '..', 'assets', 'offline.html')
];
function handleTrustedIpc(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (acceptance) { acceptance.assertTree(acceptance.dirs.exports); acceptance.assertDatabase(); }
    assertTrustedIpcSender(event, launcherTrustedFiles);
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window.isDestroyed() || !BrowserWindow.getAllWindows().includes(window)) throw new Error('Cửa sổ Desktop không được phép.');
    return handler(event, ...args);
  });
}

handleTrustedIpc('ktc-get-export-root', async () => {
  const configured = readConfiguredExportRoot();
  const resolved = resolveWritableExportRoot(configured);
  if (resolved.fallback) {
    void writeLauncherLog('WARN', 'EXCEL_NAS_UNAVAILABLE_LOCAL_FALLBACK', {
      configuredRoot: configured,
      activeRoot: resolved.root,
      reason: resolved.reason,
    });
  }
  return resolved.root;
});

handleTrustedIpc('ktc-reset-export-root', async () => {
  const root = await saveConfiguredExportRoot(DEFAULT_EXPORT_ROOT);
  const resolved = resolveWritableExportRoot(root);
  await ensureCurrentMonthlyFolder();
  return resolved.root;
});

handleTrustedIpc('ktc-choose-export-root', async () => {
  if (acceptance || desktopPackage.ktcStoreDistribution === true) {
    return { canceled: true, exportRoot: DEFAULT_EXPORT_ROOT };
  }
  const current = normalizeExportRoot(process.env.KTC_EXPORT_ROOT || DEFAULT_EXPORT_ROOT);
  const result = await dialog.showOpenDialog({
    title: 'Chọn thư mục lưu Excel KTC',
    defaultPath: current,
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'Chọn thư mục'
  });
  if (result.canceled || !result.filePaths?.[0]) {
    return { canceled: true, exportRoot: current };
  }
  const exportRoot = await saveConfiguredExportRoot(result.filePaths[0]);
  await fsp.mkdir(exportRoot, { recursive: true });
  return { canceled: false, exportRoot };
});

handleTrustedIpc('ktc-save-statistics-excel', async (_event, payload = {}) => {
  const content = String(payload.content || '');
  if (!content) throw new Error('Không có dữ liệu thống kê để xuất Excel.');
  if (Buffer.byteLength(content, 'utf8') > 20 * 1024 * 1024) throw new Error('File thống kê vượt quá giới hạn 20 MB.');
  const resolved = resolveWritableExportRoot(process.env.KTC_EXPORT_ROOT || readConfiguredExportRoot());
  const root = resolved.root;
  const year = String(payload.year || new Date().getFullYear()).replace(/[^0-9]/g, '') || String(new Date().getFullYear());
  const folder = path.join(root, year, 'Thống kê');
  await fsp.mkdir(folder, { recursive: true });
  const fileName = safeExportFileName(payload.fileName, `KTC_ThongKe_${year}.xls`);
  const filePath = path.join(folder, fileName.toLowerCase().endsWith('.xls') ? fileName : `${fileName}.xls`);
  await atomicWrite(filePath, content);
  return { success: true, filePath, exportRoot: root, fallback: Boolean(resolved.fallback) };
});

const originalReaddir = fsp.readdir.bind(fsp);
fsp.readdir = async (...args) => {
  const entries = await originalReaddir(...args);
  return entries.filter((entry) => {
    const name = typeof entry === 'string' ? entry : entry?.name;
    return !String(name || '').startsWith('~$');
  });
};

global.__KTC_STARTUP_MARK__('main_require_begin');
void writeLauncherLog('INFO', 'STARTUP_MAIN_REQUIRE_BEGIN', { elapsedMs: startupElapsedMs() });
// The portable target is manually updated: do not load electron-updater or
// its dependency graph during startup. Installed builds check after the first
// window is created; updater setup must never delay first paint.
if (!acceptance && !process.env.PORTABLE_EXECUTABLE_FILE && app.isPackaged) {
  app.whenReady().then(() => {
    setTimeout(() => {
      try {
        require('./autoUpdate.cjs');
        void writeLauncherLog('INFO', 'AUTO_UPDATER_LOADED_AFTER_STARTUP', { elapsedMs: startupElapsedMs() });
      } catch (error) {
        void writeLauncherLog('ERROR', 'AUTO_UPDATER_LOAD_FAILED', safeCrashSummary(error));
      }
    }, 10000);
  });
}
if (bundledFrontendEnabled) {
  // Ensure interception is registered BEFORE main.cjs creates its first window.
  app.whenReady().then(async () => {
    const { installBundledFrontend } = require('./bundledFrontend.cjs');
    // An older remote KTC version may have registered a service worker on this
    // origin. Remove only that worker cache once, preserving cookies and local DB.
    const swMarker = path.join(app.getPath('userData'), 'bundled-frontend-sw-cleaned-v1');
    if (!fs.existsSync(swMarker)) {
      await session.defaultSession.clearStorageData({ storages: ['serviceworkers'] });
      await fsp.writeFile(swMarker, '1', 'utf8');
    }
    await installBundledFrontend({
      session, net, frontendOrigin: FRONTEND_URL,
      root: path.join(__dirname, '..', 'frontend', 'dist'),
      log: (event, payload) => void writeLauncherLog('INFO', event, payload)
    });
    global.__KTC_STARTUP_MARK__('bundled_fe_ready');
    require('./main.cjs');
    global.__KTC_STARTUP_MARK__('main_require_end');
    void writeLauncherLog('INFO', 'STARTUP_MAIN_REQUIRE_END', { elapsedMs: startupElapsedMs() });
  }).catch((error) => {
    void writeLauncherLog('ERROR', 'BUNDLED_FE_SETUP_FAILED', safeCrashSummary(error));
    dialog.showErrorBox('KTC Desktop', 'Không tải được Frontend đã đóng gói. Vui lòng cài lại bản TEST mới.');
    app.quit();
  });
} else {
  acceptanceMark?.('main-require');
  require('./main.cjs');
  acceptanceMark?.('main-loaded');
  global.__KTC_STARTUP_MARK__('main_require_end');
  void writeLauncherLog('INFO', 'STARTUP_MAIN_REQUIRE_END', { elapsedMs: startupElapsedMs() });
}

}
boot().catch(error=>{ acceptanceMark?.('boot-failed',error);console.error(error.message); app.exit(1); });
