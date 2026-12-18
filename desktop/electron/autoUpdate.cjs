const { verifyUpdateMetadata, fetchSignedMetadata, requireTrustKey } = require('./updateMetadataTrust.cjs');
const { assertOfficialProfile, verifyInstaller, guardInstall, requireSignerPin } = require('./installerTrust.cjs');
const path = require('node:path');
const packageMetadata = require('../package.json');
const { app, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const { createDesktopLogger } = require('./desktopLog.cjs');
const { resolveDistributionFeed } = require('./updateChannel.cjs');
const { ktcDeploymentEnvironment, ktcStoreDistribution, ktcUpdateChannel, ktcDistributionFeeds, ktcUpdateTrustKeys } = require('../package.json');
// Update notifications identify the incoming release, not the installed build's display label.

// electron-builder portable executables are replaced manually; the installer
// updater must not attempt to install over a portable running executable.
function isPortableBuild(env = process.env) {
  return Boolean(String(env.PORTABLE_EXECUTABLE_FILE || '').trim());
}

const UPDATE_CHECK_DELAY_MS = 8000;
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

let pendingTrust = null;
let downloaded = null;
let checking = false;
let updateDialogOpen = false;
let installDialogOpen = false;
let shuttingDown = false;
app.once('before-quit', () => { shuttingDown = true; });

const writeUpdateLog = createDesktopLogger(() => app.getPath('userData'));
function logUpdate(event, payload = {}) {
  try {
    void writeUpdateLog(event.includes('FAILED') || event === 'ERROR' ? 'WARN' : 'INFO', `KTC_AUTO_UPDATE_${event}`, payload);
  } catch {
    // Never let update diagnostics affect the production app.
  }
}

async function checkForUpdates() {
  if (!updateSettings || !app.isPackaged || ktcStoreDistribution === true || process.windowsStore === true || isPortableBuild() || pendingTrust || checking || updateDialogOpen || installDialogOpen || shuttingDown) return;
  checking = true;
  try {
    logUpdate('CHECK', { currentVersion: app.getVersion(), channel: updateSettings.channel, allowPrerelease: updateSettings.allowPrerelease });
    await autoUpdater.checkForUpdates();
  } catch (error) {
    logUpdate('CHECK_FAILED', { message: error?.message || String(error) });
  } finally {
    checking = false;
  }
}

// TEST installers are updated only from beta.yml / prerelease GitHub assets.
// Never let an experimental TEST build receive production latest.yml releases.
let updateSettings = null;
try {
  assertOfficialProfile(packageMetadata);
  if (!app.isPackaged || process.windowsStore === true || isPortableBuild()) throw new Error('Non-installer profile');
  if(packageMetadata.ktcOfficialAppId !== (ktcDeploymentEnvironment==='test'?'vn.ktc.productioncontrol.test':'vn.ktc.productioncontrol')) throw new Error('Missing official app identity');
  requireTrustKey(ktcUpdateTrustKeys,ktcDeploymentEnvironment);
  requireSignerPin(packageMetadata.ktcUpdateSignerPins,ktcDeploymentEnvironment);
  const settings = resolveDistributionFeed(ktcDeploymentEnvironment, ktcUpdateChannel, ktcDistributionFeeds);
  autoUpdater.setFeedURL({ provider: settings.provider, owner: settings.owner, repo: settings.repo, channel: settings.channel });
  updateSettings = settings;
  autoUpdater.channel = updateSettings.channel;
} catch (error) {
  updateSettings = null;
  logUpdate('CONFIG_FAILED', { message: error.message });
}
// Do not switch channels automatically when resolving a newer release.
autoUpdater.allowDowngrade = false;
autoUpdater.allowPrerelease = updateSettings?.allowPrerelease === true;
autoUpdater.autoDownload = false;
// An explicit 'Later' must not silently install when the worker closes KTC.
autoUpdater.autoInstallOnAppQuit = false;
const installApproved = guardInstall(autoUpdater, () => {
  assertOfficialProfile(packageMetadata);
  if (!downloaded || !pendingTrust || shuttingDown) throw new Error('No authorized installer');
  // Electron-updater's actual NSIS installation target must be the file verified
  // for this user-approved download. Missing or changed target fails closed.
  const target = autoUpdater.installerPath;
  if (typeof target !== 'string' || !path.isAbsolute(target) ||
      path.resolve(target).toLowerCase() !== path.resolve(downloaded).toLowerCase()) throw new Error('Installer target changed');
  verifyInstaller(downloaded, pendingTrust, ktcDeploymentEnvironment, pendingTrust.version, packageMetadata.ktcUpdateSignerPins);
});

autoUpdater.on('checking-for-update', () => logUpdate('CHECKING'));
autoUpdater.on('update-not-available', (info) => logUpdate('NO_UPDATE', { version: info?.version }));
autoUpdater.on('error', (error) => logUpdate('ERROR', { message: error?.message || String(error) }));

autoUpdater.on('update-available', async (info) => {
  if (!updateSettings || !app.isPackaged || ktcStoreDistribution === true || process.windowsStore === true || isPortableBuild() || updateDialogOpen || installDialogOpen || shuttingDown) return;
  updateDialogOpen = true;
  pendingTrust = null;
  downloaded = null;

  try {
    const envelope = await fetchSignedMetadata(updateSettings, info.version);
    verifyUpdateMetadata({ envelope, info, settings: updateSettings, environment: ktcDeploymentEnvironment, currentVersion: app.getVersion(), keys: ktcUpdateTrustKeys, feeds: ktcDistributionFeeds });
    const result = await dialog.showMessageBox({
      type: 'info',
      title: 'KTC Production Control - Có bản cập nhật',
      message: `Đã có bản cập nhật mới cho KTC ${info.version}.`,
      detail: 'Ứng dụng sẽ tải bản cập nhật từ GitHub và cài đặt khi bạn xác nhận. Dữ liệu Excel và cấu hình trên máy được giữ nguyên.',
      buttons: ['Cập nhật ngay', 'Để sau'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    });

    if (result.response !== 0 || shuttingDown) return;

    pendingTrust = verifyUpdateMetadata({ envelope, info, settings: updateSettings, environment: ktcDeploymentEnvironment, currentVersion: app.getVersion(), keys: ktcUpdateTrustKeys, feeds: ktcDistributionFeeds });
    await autoUpdater.downloadUpdate();
  } catch (error) {
    pendingTrust = null;
    downloaded = null;
    logUpdate('DOWNLOAD_FAILED', { message: error?.message || String(error) });
    await dialog.showMessageBox({
      type: 'warning',
      title: 'Không thể cập nhật KTC',
      message: 'Không tải được bản cập nhật lúc này.',
      detail: 'Bạn có thể tiếp tục sử dụng phiên bản hiện tại và thử lại sau.',
      buttons: ['Đóng']
    }).catch(() => {});
  } finally {
    updateDialogOpen = false;
  }
});

autoUpdater.on('update-downloaded', async (info) => {
  if (!updateSettings || !app.isPackaged || ktcStoreDistribution === true || process.windowsStore === true || isPortableBuild() || installDialogOpen || shuttingDown) return;
  installDialogOpen = true;
  try {
  if (!pendingTrust || info.version !== pendingTrust.version || typeof info.downloadedFile !== 'string') throw new Error('Unsolicited installer');
  downloaded = verifyInstaller(info.downloadedFile, pendingTrust, ktcDeploymentEnvironment, info.version, packageMetadata.ktcUpdateSignerPins);
  logUpdate('DOWNLOADED', { version: info?.version });
  const result = await dialog.showMessageBox({
    type: 'info',
    title: 'KTC Production Control - Sẵn sàng cập nhật',
    message: `Bản cập nhật KTC ${info.version} đã tải xong.`,
    detail: 'Ứng dụng sẽ đóng và cài bản mới. Sau đó bạn mở KTC Production Control như bình thường.',
    buttons: ['Cài đặt và khởi động lại', 'Để lần sau'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  }).catch(() => ({ response: 1 }));

  if (result.response === 0 && !shuttingDown) {
    installApproved();
  }
  } catch (error) {
    logUpdate('INSTALL_FAILED', { message: error?.message || String(error) });
  } finally {
    pendingTrust = null;
    downloaded = null;
    installDialogOpen = false;
  }
});

app.whenReady().then(() => {
  if (!updateSettings || !app.isPackaged || ktcStoreDistribution === true || process.windowsStore === true || isPortableBuild()) return;
  const firstCheck = setTimeout(() => void checkForUpdates(), UPDATE_CHECK_DELAY_MS);
  const periodicCheck = setInterval(() => void checkForUpdates(), UPDATE_CHECK_INTERVAL_MS);
  firstCheck.unref?.();
  periodicCheck.unref?.();
  app.once('will-quit', () => {
    clearTimeout(firstCheck);
    clearInterval(periodicCheck);
  });
});

module.exports = { checkForUpdates, isPortableBuild };
