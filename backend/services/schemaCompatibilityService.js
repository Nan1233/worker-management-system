const db = require('../config/db');

const columnCache = new Map();

function assertIdentifier(value, label) {
  const text = String(value || '').trim();
  if (!/^[A-Za-z0-9_]+$/.test(text)) {
    throw new Error(`${label} không hợp lệ`);
  }
  return text;
}

async function hasColumn(tableName, columnName) {
  const table = assertIdentifier(tableName, 'Tên bảng');
  const column = assertIdentifier(columnName, 'Tên cột');
  const cacheKey = `${table}.${column}`.toLowerCase();

  const isWorker = process.env.KTC_CLOUDFLARE_WORKER === 'true' || Boolean(globalThis.__KTC_CLOUDFLARE_WORKER);
  const cached = columnCache.get(cacheKey);
  if (cached === true) return true;
  if (cached && typeof cached.then === 'function' && !isWorker) return cached;
  if (cached && cached.missingUntil > Date.now()) return false;

  const promise = (async () => {
    const [rows] = await db.promise().query(
      `SELECT 1 AS found
         FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = ?
          AND COLUMN_NAME = ?
        LIMIT 1`,
      [table, column]
    );
    return Array.isArray(rows) && rows.length > 0;
  })();

  if (!isWorker) columnCache.set(cacheKey, promise);
  try {
    const result = await promise;
    columnCache.set(cacheKey, result ? true : { missingUntil: Date.now() + 60_000 });
    return result;
  } catch (error) {
    if (columnCache.get(cacheKey) === promise) columnCache.delete(cacheKey);
    throw error;
  }
}

function clearSchemaCompatibilityCache() {
  columnCache.clear();
}

module.exports = {
  hasColumn,
  clearSchemaCompatibilityCache,
  _private: {
    assertIdentifier,
    columnCache
  }
};
