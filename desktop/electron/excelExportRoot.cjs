const fsSync = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const NAS_EXPORT_ROOT = '\\\\KTCNAS\\Public\\3. SẢN XUẤT-製造\\Linh tinh';
const acceptance = require('./task18Acceptance.cjs').getAcceptance();
const pkg = require('../package.json');
function defaultExportFolder(metadata) {
  if (metadata.ktcStoreDistribution === true && metadata.ktcDeploymentEnvironment === 'test') return 'KTC-Store-Test';
  if (metadata.ktcDeploymentEnvironment === 'test' && !metadata.ktcStoreDistribution) return 'KTC-Test';
  if (metadata.ktcDeploymentEnvironment === 'production' && !metadata.ktcStoreDistribution) return 'KTC';
  throw new Error('Invalid Excel fallback deployment environment');
}
const LOCAL_FALLBACK_EXPORT_ROOT = acceptance ? acceptance.dirs.exports : path.join(os.homedir(), 'Documents', defaultExportFolder(pkg), 'Bao cao san xuat');

function resolveExportRoot(configured) {
  if (acceptance) {
    if (configured !== acceptance.dirs.exports) throw new Error('TASK18 export root mismatch');
    acceptance.assertTree(acceptance.dirs.exports); return acceptance.dirs.exports;
  }
  const raw = require('../package.json').ktcStoreDistribution === true ? '' : String(configured || '').trim();
  if (/[\u0000-\u001f]/.test(raw) || /^\\\\[?.]\\/.test(raw)) {
    throw Object.assign(new Error('Đường dẫn lưu Excel không hợp lệ'), { code: 'EXPORT_ROOT_INVALID' });
  }
  if (raw.startsWith('\\\\') && !/^\\\\[^\\/]+\\[^\\/]+(?:[\\/]|$)/.test(raw)) {
    throw Object.assign(new Error('Đường dẫn NAS phải có tên máy chủ và thư mục chia sẻ'), { code: 'EXPORT_ROOT_INVALID' });
  }
  const preferredRoot = !raw
    ? LOCAL_FALLBACK_EXPORT_ROOT
    : /^linh\s*tinh$/i.test(raw)
      ? NAS_EXPORT_ROOT
      : /^\\\\/.test(raw)
        ? raw.replace(/[\\/]+$/g, '')
        : path.resolve(raw);

  if (!/^\\\\/.test(preferredRoot)) {
    try {
      fsSync.mkdirSync(preferredRoot, { recursive: true });
      fsSync.accessSync(preferredRoot, fsSync.constants.R_OK | fsSync.constants.W_OK);
    } catch (_) {
      // A user-selected local folder may disappear. Fall back to the known
      // local KTC folder rather than breaking Excel export.
      try {
        fsSync.mkdirSync(LOCAL_FALLBACK_EXPORT_ROOT, { recursive: true });
        fsSync.accessSync(LOCAL_FALLBACK_EXPORT_ROOT, fsSync.constants.R_OK | fsSync.constants.W_OK);
        return LOCAL_FALLBACK_EXPORT_ROOT;
      } catch (_) {
        return preferredRoot;
      }
    }
    return preferredRoot;
  }

  // NAS is always preferred. Only when it cannot be created/accessed do we
  // switch to the local fallback. This keeps existing NAS behaviour unchanged
  // while preventing an offline NAS from aborting the whole export job.
  try {
    fsSync.mkdirSync(preferredRoot, { recursive: true });
    fsSync.accessSync(preferredRoot, fsSync.constants.R_OK | fsSync.constants.W_OK);
    return preferredRoot;
  } catch (_) {
    try {
      fsSync.mkdirSync(LOCAL_FALLBACK_EXPORT_ROOT, { recursive: true });
      fsSync.accessSync(LOCAL_FALLBACK_EXPORT_ROOT, fsSync.constants.R_OK | fsSync.constants.W_OK);
      return LOCAL_FALLBACK_EXPORT_ROOT;
    } catch (_) {
      // Preserve the original root if even the local fallback is unavailable;
      // the caller will surface the actual filesystem error.
      return preferredRoot;
    }
  }
}

module.exports = { NAS_EXPORT_ROOT, LOCAL_FALLBACK_EXPORT_ROOT, resolveExportRoot, defaultExportFolder };
