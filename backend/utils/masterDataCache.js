const { TtlCache } = require("./cache");

const pendingLoads = new Map();
class MasterDataCache extends TtlCache {
  delete(key) {
    pendingLoads.delete(key);
    return super.delete(key);
  }
  deleteByPrefix(prefix) {
    for (const key of pendingLoads.keys()) {
      if (String(key).startsWith(prefix)) pendingLoads.delete(key);
    }
    return super.deleteByPrefix(prefix);
  }
  clear() {
    pendingLoads.clear();
    return super.clear();
  }
}
const masterDataCache = new MasterDataCache({ maxEntries: 300 });

const TTL = Object.freeze({
  // Short TTL so manual SQL/master edits reach workers within ~1 minute.
  machines: 60 * 1000,
  productStandards: 60 * 1000,
  defects: 60 * 60 * 1000,
  deductions: 60 * 60 * 1000,
});

async function getOrLoadMasterData(cacheKey, ttlMs, loader) {
  const cached = masterDataCache.get(cacheKey);
  if (cached !== undefined && cached !== null) return cached;

  if (pendingLoads.has(cacheKey)) return pendingLoads.get(cacheKey);

  const pending = Promise.resolve()
    .then(loader)
    .then((data) => {
      if (pendingLoads.get(cacheKey) === pending) masterDataCache.set(cacheKey, data, ttlMs);
      return data;
    })
    .finally(() => { if (pendingLoads.get(cacheKey) === pending) pendingLoads.delete(cacheKey); });

  pendingLoads.set(cacheKey, pending);
  return pending;
}

module.exports = { masterDataCache, TTL, getOrLoadMasterData };
