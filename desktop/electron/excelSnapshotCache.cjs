'use strict';
const { createHash } = require('node:crypto');

// Process-local only: never read user-edited files, never persist credentials
// or cache generated reports across application restarts / versions.
function snapshotKey({ apiBaseUrl, token, date, payload }) {
  if (!token || !payload || payload.dataSource !== 'tidb.production_reports.approved') return null;
  const hash = createHash('sha256');
  const append = value => {
    const json = JSON.stringify(value);
    if (json === undefined) throw Error('Invalid snapshot field');
    hash.update(String(Buffer.byteLength(json)) + ':').update(json);
  };
  append(['ktc-export-snapshot-v1', apiBaseUrl, token, date]);
  // Preserve exact property/array order: an equivalent but reordered payload
  // can miss the cache, but must never produce a false hit.
  for (const [key, value] of Object.entries(payload)) {
    append(key);
    if (key === 'processes' && value && typeof value === 'object') {
      append(Object.keys(value));
      for (const [code, processData] of Object.entries(value)) {
        append(code); append(processData);
      }
    } else append(value);
  }
  return hash.digest('hex');
}
function createSnapshotCache({ maxBytes = 64 * 1024 * 1024, maxEntries = 12 } = {}) {
  const entries = new Map();
  let bytes = 0;
  function remove(key) {
    const entry = entries.get(key);
    if (entry) { bytes -= entry.bytes; entries.delete(key); }
  }
  return {
    get(key) {
      const entry = key && entries.get(key);
      if (!entry) return null;
      entries.delete(key); entries.set(key, entry);
      return entry.built;
    },
    put(key, built) {
      if (!key || !built || !Array.isArray(built.processes)) return false;
      const files = [built.summary, ...built.processes].filter(Boolean);
      if (!files.length || files.some(f => !Buffer.isBuffer(f.buffer))) return false;
      const size = files.reduce((n, f) => n + f.buffer.length, 0);
      if (!size || size > maxBytes || maxEntries < 1) return false;
      remove(key);
      while (entries.size >= maxEntries || bytes + size > maxBytes) remove(entries.keys().next().value);
      entries.set(key, { built, bytes: size }); bytes += size;
      return true;
    },
    clear() { entries.clear(); bytes = 0; },
    stats() { return { entries: entries.size, bytes }; }
  };
}
module.exports = { snapshotKey, createSnapshotCache };
