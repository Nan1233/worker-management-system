const { invalidateDashboardCache } = require("./dashboardSummaryCache");
const { TtlCache } = require("../utils/cache");
const managerListCache = new TtlCache({ maxEntries: 300 });
const MANAGER_LIST_TTL_MS = 15000;

function invalidateManagerReportLists() {
    managerListCache.deleteByPrefix("manager:pending:");
    managerListCache.deleteByPrefix("manager:approved:");
    invalidateDashboardCache();
}

module.exports = { managerListCache, MANAGER_LIST_TTL_MS, invalidateManagerReportLists };
