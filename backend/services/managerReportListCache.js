const { TtlCache } = require("../utils/cache");
const managerListCache = new TtlCache({ maxEntries: 300 });
const MANAGER_LIST_TTL_MS = 15000;

let generation = 0;
const managerListGeneration = () => generation;
function publishManagerReportList(key, value, observedGeneration) {
    if (observedGeneration !== generation) return false;
    managerListCache.set(key, value, MANAGER_LIST_TTL_MS);
    return true;
}

function invalidateManagerReportLists() {
    generation++;
    managerListCache.deleteByPrefix("manager:pending:");
    managerListCache.deleteByPrefix("manager:approved:");
}

module.exports = { managerListCache, MANAGER_LIST_TTL_MS, invalidateManagerReportLists, managerListGeneration, publishManagerReportList };
