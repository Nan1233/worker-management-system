const db = require("../config/db");
const { resolveStandard } = require("./standardResolutionService");
const { explicitGcWorkType } = require("../utils/gcMachineWorkType");

const normalizeMode = (value) => String(value || "").trim().toUpperCase();
const finiteNumber = (value) => {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
};

const ZERO_STANDARD_GC_LONG_CODES = new Set(["XUATNHAP", "KTCD", "TAIPP"]);

async function getManualOutputCeilingViolation(body = {}, { onResolvedStandard = null, query = (sql, params) => db.promise().query(sql, params), resolve = resolveStandard } = {}) {
    const mode = normalizeMode(body.operation_mode || body.execution_method);
    if (mode !== "MANUAL") return null;
    const processId = finiteNumber(body.process_id);
    const productCode = String(body.product_name || "").trim();
    const workDate = String(body.work_date || "").slice(0, 10);
    const actualTime = finiteNumber(body.actual_time);
    const enteredOk = finiteNumber(body.tt_ok);
    if (!processId || !productCode || actualTime <= 0) return null;

    // GC/Lồng Tay special jobs XUATNHAP, KTCD, TAIPP intentionally have
    // standard_output = 0 and do not have historical standard versions.
    // They must bypass the generic output-ceiling resolver completely.
    let processCode = String(body.process_code || body.extra_data?.process_code || "").trim().toUpperCase();
    // Process identity affects this resolver only for special zero-standard jobs
    // or an explicit Cắt/Lồng choice. Otherwise both GC and non-GC pass null
    // work type and the resolver itself enforces the historical contract.
    const needsProcessIdentity = ZERO_STANDARD_GC_LONG_CODES.has(productCode.toUpperCase()) || Boolean(explicitGcWorkType({ isGc: true, operationType: body.operation_type }));
    if (!processCode && needsProcessIdentity) {
        const [processRows] = await query(
            "SELECT process_code FROM processes WHERE id = ? LIMIT 1",
            [processId]
        );
        processCode = String(processRows?.[0]?.process_code || "").trim().toUpperCase();
    }
    if (processCode === "GC" && ZERO_STANDARD_GC_LONG_CODES.has(productCode.toUpperCase())) {
        return null;
    }

    // GC manual reports have no machine: the worker's Cắt/Lồng choice (operation_type) is the only source
    // of the work type. Without it (or for other processes) the resolver behaves exactly as before.
    const workType = explicitGcWorkType({ isGc: processCode === "GC", operationType: body.operation_type });
    const resolved = await resolve({ processId, productCode, machineId: null, machineCode: null, workDate, operationMode: "MANUAL", workType });
    if (typeof onResolvedStandard === "function") {
        onResolvedStandard({ processId, productCode, workDate, operationMode: "MANUAL", workType, value: resolved });
    }
    const standardOutput = finiteNumber(resolved?.standardOutput);
    if (standardOutput <= 0) return null;
    const maximumOk = standardOutput * actualTime * 2;
    if (enteredOk > maximumOk + 0.0001) {
        return { success: false, code: "OUTPUT_OVER_200_PERCENT", message: "Sản lượng OK vượt 200% định mức theo thời gian thực tế", errors: { tt_ok: `OK tối đa ${Math.floor(maximumOk).toLocaleString("vi-VN")} sản phẩm (200% × ${standardOutput} sp/giờ × ${actualTime} giờ)` } };
    }
    return null;
}

module.exports = { getManualOutputCeilingViolation };
