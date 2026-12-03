const machineModel = require("../models/machineModel");
const { TTL, getOrLoadMasterData } = require("../utils/masterDataCache");

// Versioned key forces a fresh DB read after machine master data is populated externally.
const MACHINE_CACHE_VERSION = "v3";

async function getMachinesByProcess(processId) {
  const cacheKey = `machines:${MACHINE_CACHE_VERSION}:${processId}`;
  return getOrLoadMasterData(
    cacheKey,
    TTL.machines,
    () => machineModel.findByProcess(processId)
  );
}

module.exports = { getMachinesByProcess };
