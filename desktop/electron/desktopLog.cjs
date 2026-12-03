const fs = require('node:fs/promises');
const path = require('node:path');

const SECRET_KEY_PATTERN = /(password|passwd|token|authorization|cookie|secret|credential|api[_-]?key)/i;
const PATH_KEY_PATTERN = /(filePath|backupPath|pendingPath|replacementPath|folder|userData|exportRoot|frontendIndex|processBackupRoot)$/i;
const URL_KEY_PATTERN = /(url|uri)$/i;

function redactLogText(value) {
  return String(value)
    .replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED_JWT]')
    .replace(/((?:password|passwd|access[_-]?token|refresh[_-]?token|api[_-]?key|secret|authorization|cookie)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)\s*/gi, '$1[REDACTED] ')
    .replace(/[\r\n]/g, ' ');
}

function safeUrlForLog(value) {
  try {
    const parsed = new URL(String(value));
    return redactLogText(`${parsed.origin}${parsed.pathname}`);
  } catch {
    return '[INVALID_URL]';
  }
}

function sanitizeLogDetails(value, key = '', seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (SECRET_KEY_PATTERN.test(key)) return '[REDACTED]';
  if (typeof value === 'string') {
    if (URL_KEY_PATTERN.test(key)) return safeUrlForLog(value);
    if (PATH_KEY_PATTERN.test(key)) return value.includes('\\') ? path.win32.basename(value) : path.basename(value);
    if (/^stack$/i.test(key)) return '[OMITTED_STACK]';
    return redactLogText(value).slice(0, 8192);
  }
  if (typeof value !== 'object') return value;
  if (seen.has(value)) return '[CIRCULAR]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeLogDetails(item, key, seen));
  const result = Object.create(null);
  for (const [childKey, childValue] of Object.entries(value)) {
    result[childKey] = sanitizeLogDetails(childValue, childKey, seen);
  }
  return result;
}

function nowText() {
  return new Date().toISOString();
}

function normalizeError(error) {
  if (error instanceof Error) {
    return { message: error.message, stack: error.stack, code: error.code };
  }
  return { message: String(error) };
}

async function rotateDesktopLogIfNeeded(logPath) {
  const configuredMb = Number(process.env.DESKTOP_LOG_MAX_MB || 8);
  const maxBytes = (Number.isFinite(configuredMb) ? Math.min(128, Math.max(1, configuredMb)) : 8) * 1024 * 1024;
  try {
    const stat = await fs.stat(logPath);
    if (stat.size < maxBytes) return;
    for (let index = 4; index >= 1; index -= 1) {
      const source = `${logPath}.${index}`;
      const target = `${logPath}.${index + 1}`;
      await fs.rm(target, { force: true }).catch(() => {});
      await fs.rename(source, target).catch(() => {});
    }
    await fs.rename(logPath, `${logPath}.1`).catch(() => {});
  } catch {
    // A missing log file does not require rotation.
  }
}

function createDesktopLogger(getUserDataPath) {
  let queue = Promise.resolve();
  return function writeLog(level, message, details) {
    let serialized = '';
    try {
      if (details !== undefined) {
        serialized = ' ' + (JSON.stringify(sanitizeLogDetails(details), (_key, value) =>
          typeof value === 'bigint' ? String(value) : value) || '').slice(0, 32768);
      }
    } catch {
      serialized = ' [DETAILS_UNAVAILABLE]';
    }
    const line = `[${nowText()}] [${level}] ${redactLogText(message).slice(0, 256)}${serialized}\n`;
    const persist = async () => {
      try {
        const folder = path.join(getUserDataPath(), 'logs');
        const logPath = path.join(folder, 'desktop.log');
        await fs.mkdir(folder, { recursive: true });
        await rotateDesktopLogIfNeeded(logPath);
        await fs.appendFile(logPath, line, 'utf8');
      } catch {
        // Logging must never crash the desktop application.
      }
      try {
        const method = level === 'ERROR' ? console.error : level === 'WARN' ? console.warn : console.log;
        method(line.trim());
      } catch {}
    };
    queue = queue.then(persist, persist);
    return queue;
  };
}

module.exports = {
  createDesktopLogger,
  normalizeError,
  sanitizeLogDetails,
  safeUrlForLog,
};
