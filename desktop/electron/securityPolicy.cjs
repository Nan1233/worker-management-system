'use strict';

const path = require('node:path');

const DEFAULT_IMPORT_MAX_BYTES = 50 * 1024 * 1024;
const DEFAULT_PREVIEW_TTL_MS = 10 * 60 * 1000;
const DEFAULT_TRUSTED_WEB_ORIGIN = 'https://ktc-frontend.nan978971.workers.dev';

function normalizedFilePathFromUrl(targetUrl) {
  try {
    const url = new URL(String(targetUrl || ''));
    if (url.protocol !== 'file:' || url.hostname) return null;
    let pathname = decodeURIComponent(url.pathname || '');
    if (process.platform === 'win32' && /^\/[A-Za-z]:\//.test(pathname)) pathname = pathname.slice(1);
    return path.resolve(pathname);
  } catch {
    return null;
  }
}

function getTrustedWebOrigin() {
  const configured = String(process.env.KTC_WEB_ORIGIN || '').trim().replace(/\/+$/, '');
  return configured || DEFAULT_TRUSTED_WEB_ORIGIN;
}

function isTrustedRendererNavigation(targetUrl, trustedFiles = []) {
  try {
    const parsed = new URL(String(targetUrl || ''));
    const acceptance = require('./task18Acceptance.cjs').getAcceptance();
    if (acceptance) {
      // HashRouter fragments identify client-side routes, not HTTP destinations.
      // Only the explicit source real-UI acceptance root may carry a fragment.
      // Keep assertUrl strict for all actual requests and other profiles.
      if (process.env.KTC_TASK18_REAL_UI === '1' && acceptance.runtimeTest &&
          parsed.pathname === '/' && !parsed.search && parsed.hash.startsWith('#/')) {
        parsed.hash = '';
        acceptance.assertUrl(parsed.href, false);
      } else acceptance.assertUrl(String(targetUrl),false);
      return true;
    }
    if (parsed.protocol === 'https:' && parsed.origin === getTrustedWebOrigin()) return true;
  } catch {
    // Continue with the packaged file check below.
  }

  if (require('./task18Acceptance.cjs').getAcceptance()) return false;
  const candidate = normalizedFilePathFromUrl(targetUrl);
  if (!candidate) return false;
  const trusted = new Set((trustedFiles || []).map((file) => path.resolve(String(file || ''))));
  return trusted.has(candidate);
}

function isTrustedIpcSender(event, trustedFiles = []) {
  try {
    const sender = event?.sender;
    const frame = event?.senderFrame;
    return Boolean(sender && !sender.isDestroyed() && frame &&
      frame === sender.mainFrame &&
      isTrustedRendererNavigation(frame.url, trustedFiles));
  } catch {
    return false;
  }
}

function assertTrustedIpcSender(event, trustedFiles = []) {
  if (!isTrustedIpcSender(event, trustedFiles)) {
    throw Object.assign(new Error('Nguồn yêu cầu Desktop không được phép.'), { code: 'KTC_IPC_FORBIDDEN' });
  }
}

function isSafeExternalUrl(targetUrl) {
  if (require('./task18Acceptance.cjs').getAcceptance()) return false;
  try {
    const url = new URL(String(targetUrl || ''));
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function isRetrySafeMethod(method) {
  return ['GET', 'HEAD', 'OPTIONS'].includes(String(method || 'GET').trim().toUpperCase());
}

function assertImportFileSize(statOrSize, maxBytes = DEFAULT_IMPORT_MAX_BYTES) {
  if (typeof statOrSize?.isFile === 'function' && !statOrSize.isFile()) {
    throw Object.assign(new Error('Đường dẫn import không phải file Excel.'), { code: 'KTC_IMPORT_FILE_STAT_INVALID' });
  }
  const size = typeof statOrSize === 'number' ? statOrSize : Number(statOrSize?.size ?? NaN);
  if (!Number.isFinite(size) || size < 0) {
    const error = new Error('Không xác định được kích thước file Excel import.');
    error.code = 'KTC_IMPORT_FILE_STAT_INVALID';
    throw error;
  }
  if (size > maxBytes) {
    const error = new Error(`File Excel import vượt giới hạn ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    error.code = 'KTC_IMPORT_FILE_TOO_LARGE';
    throw error;
  }
  return size;
}

class ReportImportPreviewGuard {
  constructor({ ttlMs = DEFAULT_PREVIEW_TTL_MS, now = () => Date.now() } = {}) {
    this.ttlMs = ttlMs;
    this.now = now;
    this.preview = null;
  }

  remember(filePath) {
    this.preview = { filePath: path.resolve(String(filePath || '')), createdAt: this.now() };
    return this.preview.filePath;
  }

  assertAllowed(filePath) {
    const candidate = path.resolve(String(filePath || ''));
    if (!this.preview) return this.#error('KTC_IMPORT_PREVIEW_REQUIRED', 'Hãy chọn và xem trước file Excel trước khi áp dụng.');
    if (this.now() - this.preview.createdAt > this.ttlMs) {
      this.preview = null;
      return this.#error('KTC_IMPORT_PREVIEW_EXPIRED', 'Phiên xem trước file Excel đã hết hạn. Hãy chọn lại file.');
    }
    if (candidate !== this.preview.filePath) {
      return this.#error('KTC_IMPORT_FILE_MISMATCH', 'File áp dụng không khớp file đã được chọn và xem trước.');
    }
    return candidate;
  }

  consume(filePath) {
    const candidate = this.assertAllowed(filePath);
    this.preview = null;
    return candidate;
  }

  clear() { this.preview = null; }

  #error(code, message) {
    const error = new Error(message);
    error.code = code;
    throw error;
  }
}

module.exports = {
  DEFAULT_IMPORT_MAX_BYTES,
  DEFAULT_PREVIEW_TTL_MS,
  DEFAULT_TRUSTED_WEB_ORIGIN,
  normalizedFilePathFromUrl,
  isTrustedRendererNavigation,
  isTrustedIpcSender,
  assertTrustedIpcSender,
  isSafeExternalUrl,
  isRetrySafeMethod,
  assertImportFileSize,
  ReportImportPreviewGuard,
};
