'use strict';
const { TtlCache } = require('../utils/cache');
// Process/isolate-local only. No distributed consistency guarantee.
function createDashboardSummaryCache(ttlMs = 15000) {
  const cache = new TtlCache({ maxEntries: 250 });
  let generation = 0;
  return {
    generation: () => generation,
    get: key => cache.get(key),
    publish(key, value, observedGeneration) {
      if (observedGeneration !== generation) return false;
      cache.set(key, value, ttlMs);
      return true;
    },
    invalidate() { generation++; cache.clear(); }
  };
}
const dashboardSummaryCache = createDashboardSummaryCache(Number(process.env.DASHBOARD_CACHE_TTL_MS || 15000));
const invalidateDashboardCache = () => dashboardSummaryCache.invalidate();
module.exports = { createDashboardSummaryCache, dashboardSummaryCache, invalidateDashboardCache };
