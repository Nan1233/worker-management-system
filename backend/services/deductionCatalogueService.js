const Deduction = require("../models/deductionModel");
const { masterDataCache } = require("../utils/masterDataCache");

async function getDeductionsByProcess(processId) {
    const isCVK = processId === 60006 || processId === 30002;
    const processRow = await Deduction.findProcessRow(processId);
    const processCode = String(processRow?.process_code || "").trim().toUpperCase();
    const cacheKey = `deductions:v6:${processId}`;
    // GC/CVK have self-healing canonical catalogues. Other processes must read
    // the active process-scoped DB rows directly, so changes made by admins are
    // visible immediately and a stale isolate cache cannot hide Trừ H options.
    if (isCVK || processCode === "GC") {
      masterDataCache.deleteByPrefix(cacheKey);
    }
    const data = await Deduction.getByProcess(processId, { processRow: processRow ?? null });

    console.info("[KTC][DEDUCTION_API]", JSON.stringify({
      requestedProcessId: processId,
      isCVK,
      returned: Array.isArray(data) ? data.length : 0,
    }));

    return data;
}

module.exports = { getDeductionsByProcess };
