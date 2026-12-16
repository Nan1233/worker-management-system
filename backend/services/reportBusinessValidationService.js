const { shortageHours, countedNg } = require('../../shared/inspectionK2Workbook.cjs');
const db = require("../config/db");
const { validateEncodedGcMachineProduct } = require("../utils/productMachineEligibility");
const { gcWorkTypeLabel, gcWorkTypeFromOperationType, queryWithOptionalGcWorkType } = require("../utils/gcMachineWorkType");
const { resolveStandard: defaultResolveStandard, createStandardResolver } = require("./standardResolutionService");

const defaultQuery = (sql, params = []) => new Promise((resolve, reject) => {
    db.query(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
});

const normalizeText = (value) => String(value ?? "").trim();
const uniquePositiveIds = (items, key) => [...new Set((Array.isArray(items) ? items : []).map((item) => Number(item?.[key])).filter((id) => Number.isInteger(id) && id > 0))];
const ZERO_STANDARD_GC_LONG_MANUAL_CODES = new Set(["XUATNHAP", "KTCD", "TAIPP"]);

const validateMasterData = async ({ workerId, processId, machineNo, productName, defects = [], deductions = [], ttOk, actualOutput, skipActualOutputValidation = false, allowEmptyMachine = false, operationMode = null, operationType = null, workDate, workType = null, nonProductWork = false , reuseValidatedMachine = null, knownProcessCode = null, skipWorkerProcessAssignment = false, resolvedStandardSnapshot = null, extraData = null, ttNg }, { query = defaultQuery } = {}) => {
    const resolveStandard = query === defaultQuery ? defaultResolveStandard : createStandardResolver({ query, cacheResults: false }).resolveStandard;
    const errors = {};
    const normalizedMachineNo = normalizeText(machineNo);
    const normalizedProductName = normalizeText(productName);
    // Mài manual reports can contain several product runs without assigning a
    // physical machine. The parent report stores these product codes as a
    // comma-separated display value; resolve each code independently below.
    const requestedProductCodes = [...new Set(normalizedProductName.split(",").map((code) => code.trim()).filter(Boolean))];
    const defectIds = uniquePositiveIds(defects, "defect_type_id");
    const deductionIds = uniquePositiveIds(deductions, "deduction_type_id");

    // For single-product manual validation, the same authoritative product read
    // can also establish assignment. This is a live EXISTS check, not a cached
    // or client-supplied authorization result. Keep the independent read for
    // missing products and all other paths.
    const combineAssignment = !skipWorkerProcessAssignment && !reuseValidatedMachine
        && !normalizedMachineNo && requestedProductCodes.length === 1
        && String(operationMode || "").toUpperCase() === "MANUAL"
        && Boolean(resolvedStandardSnapshot?.value);
    const [initialAssignments, machines, productRows, validDefectRows, validDeductionRows, processRows] = await Promise.all([
        skipWorkerProcessAssignment ? Promise.resolve([{ assigned: 1 }]) : combineAssignment ? Promise.resolve(null) : query(`SELECT 1 FROM worker_processes WHERE worker_id = ? AND process_id = ? LIMIT 1`, [workerId, processId]),
        normalizedMachineNo && !reuseValidatedMachine ? queryWithOptionalGcWorkType(query, (withType) => `SELECT id, machine_code${withType ? ', gc_work_type' : ''}, COALESCE(is_automatic, 0) AS is_automatic FROM machines WHERE process_id = ? AND status = 'active' AND machine_code = ? LIMIT 1`, [processId, normalizedMachineNo]) : Promise.resolve([]),
        requestedProductCodes.length && !reuseValidatedMachine ? query(
            `SELECT ps.id, ps.product_code, ps.standard_output,
                    p.process_code,
                    ${combineAssignment ? 'EXISTS(SELECT 1 FROM worker_processes wp WHERE wp.worker_id=? AND wp.process_id=ps.process_id) AS _ktc_assigned,' : ''}
                    EXISTS(SELECT 1 FROM product_machine_standards pms WHERE pms.process_id=ps.process_id AND pms.product_code=ps.product_code AND pms.is_active=1) AS has_machine_specific_standard
               FROM product_standards ps
               JOIN processes p ON p.id=ps.process_id
              WHERE ps.process_id = ? AND ps.status = 'active'
                AND UPPER(TRIM(ps.product_code)) IN (${requestedProductCodes.map(() => "UPPER(TRIM(?))").join(", ")})
              ORDER BY ps.id
              ${requestedProductCodes.length === 1 ? "LIMIT 2" : ""}`,
            [...(combineAssignment ? [workerId] : []), processId, ...requestedProductCodes]
        ) : Promise.resolve([]),
        defectIds.length ? query(`SELECT DISTINCT id, defect_code, defect_name FROM defect_types WHERE process_id = ? AND status = 'active' AND id IN (${defectIds.map(() => "?").join(",")})`, [processId, ...defectIds]) : Promise.resolve([]),
        deductionIds.length ? query(`SELECT DISTINCT d.id
             FROM deduction_types d
             LEFT JOIN processes dp ON dp.id = d.process_id
            WHERE d.status = 'active'
              AND d.id IN (${deductionIds.map(() => "?").join(",")})
              AND (
                d.process_id = ?
                OR (? = 60006 AND UPPER(TRIM(COALESCE(dp.process_code, ''))) = 'CVK')
                OR (? IN (30002, 60006)
                    AND UPPER(TRIM(COALESCE(dp.process_code, ''))) = 'GC'
                    AND UPPER(TRIM(COALESCE(?, ''))) IN ('XUATNHAP', 'KTCD', 'TAIPP'))
              )`, [...deductionIds, processId, processId, processId, workType]) : Promise.resolve([]),
        // `knownProcessCode`: process code the caller read from the report row of this same request.
        knownProcessCode ? Promise.resolve([{ process_code: knownProcessCode }]) : (requestedProductCodes.length && !reuseValidatedMachine ? Promise.resolve(null) : query(`SELECT process_code FROM processes WHERE id = ? LIMIT 1`, [processId]))
    ]);

    // A missing/invalid witness must never grant access. The no-product path
    // still performs the independent assignment check as before.
    const assignmentWitness = productRows[0]?._ktc_assigned;
    const assignments = initialAssignments ?? (
        assignmentWitness === 1 || assignmentWitness === "1" ? [{ assigned: 1 }]
        : assignmentWitness === 0 || assignmentWitness === "0" ? []
        : await query(`SELECT 1 FROM worker_processes WHERE worker_id = ? AND process_id = ? LIMIT 1`, [workerId, processId])
    );

    // Product rows already join the authoritative processes table. Reuse that
    // result only for this validation call; missing products still need the
    // original independent lookup to preserve non-product and error semantics.
    const authoritativeProcessRows = processRows ?? (productRows.length
        ? [{ process_code: productRows[0].process_code }]
        : await query(`SELECT process_code FROM processes WHERE id = ? LIMIT 1`, [processId]));
    const processCode = normalizeText(authoritativeProcessRows?.[0]?.process_code).toUpperCase();
    // Preserve the exact product identity, including the AUTO suffix.
    const products = productRows;
    // Process ID 2 is the canonical MAI identity. Keep the manual multi-product
    // resolver independent from optional/legacy process_code values in the DB row.
    const isMaiProcess = Number(processId) === 2 || processCode === "MAI";
    const isStandaloneNonProductProcess = Number(processId) === 60006 || Number(processId) === 30002 || processCode === "CVK";
    const isNonProductWork = isStandaloneNonProductProcess || nonProductWork === true;
    const canonicalDefectsById = new Map(validDefectRows.map((row) => [Number(row.id), row]));
    const authoritativeDefects = (defects || []).map((item) => ({ ...item, defect_code: canonicalDefectsById.get(Number(item?.defect_type_id))?.defect_code || null, defect_name: canonicalDefectsById.get(Number(item?.defect_type_id))?.defect_name || null }));

    if (!isStandaloneNonProductProcess && !assignments.length) errors.process_id = "Công nhân chưa được phân công công đoạn này";

    let legacyApprovedWithoutMachine = false;
    if (!normalizedMachineNo && !allowEmptyMachine && Number(workerId) > 0 && Number(processId) > 0 && workDate && normalizedProductName) {
        const legacyRows = await query(`SELECT id FROM production_reports WHERE worker_id = ? AND process_id = ? AND work_date = ? AND product_name = ? AND status = 'approved' AND (machine_no IS NULL OR TRIM(machine_no) = '') LIMIT 1`, [workerId, processId, String(workDate).slice(0, 10), normalizedProductName]);
        legacyApprovedWithoutMachine = legacyRows.length > 0;
    }

    // `reuseValidatedMachine`: the machine lines of this request were already validated (machine in process, product
    // and standard resolved on the report date, GC work type) by validateMachineLines. Re-running the same
    // machine/product/standard lookups for the first line only burns Worker subrequests.
    let machineCode = reuseValidatedMachine ? reuseValidatedMachine.machineCode : null;
    let productCode = reuseValidatedMachine ? reuseValidatedMachine.productCode : null;
    let standardOutput = null;
    let standardVersionId = null;
    let machineStandardId = null;
    let productStandardId = null;

    if (!reuseValidatedMachine) {
    if (!normalizedMachineNo) {
        if (!isNonProductWork && !allowEmptyMachine && !legacyApprovedWithoutMachine) errors.machine_no = "Vui lòng chọn máy trong danh mục";
    } else if (!machines.length) errors.machine_no = "Máy không tồn tại hoặc không thuộc công đoạn đã chọn";
    else machineCode = machines[0].machine_code;


    if (isNonProductWork) {
        productCode = null;
        standardOutput = 0;
    } else if (!normalizedProductName) {
        errors.product_name = "Vui lòng chọn sản phẩm trong danh mục";
    } else if (!products.length || (isMaiProcess && !normalizedMachineNo && requestedProductCodes.length > 1
        && requestedProductCodes.some((code) => !products.some((row) => String(row.product_code || "").trim().toUpperCase() === code.toUpperCase())))) {
        errors.product_name = "Một hoặc nhiều sản phẩm không tồn tại hoặc không thuộc công đoạn đã chọn";
    } else {
        const normalizedOperationMode = String(operationMode || (normalizedMachineNo ? "MACHINE" : "MANUAL")).toUpperCase();
        const isMaiManualMultiProduct = isMaiProcess && !normalizedMachineNo && requestedProductCodes.length > 1;

        if (isMaiManualMultiProduct) {
            const resolvedProducts = await Promise.all(requestedProductCodes.map((code) => resolveStandard({
                processId,
                productCode: code,
                machineId: null,
                machineCode: null,
                workDate,
                operationMode: "MANUAL"
            })));
            productCode = [...new Set(resolvedProducts.map((item) => item.productCode).filter(Boolean))].join(", ");
            standardOutput = resolvedProducts.reduce((sum, item) => sum + Number(item.standardOutput || 0), 0);
            standardVersionId = null;
            machineStandardId = null;
            productStandardId = null;
        } else {
        productCode = products[0].product_code;
        const isGcLongManualZeroStandard = processCode === "GC" && normalizedOperationMode === "MANUAL" && !normalizedMachineNo && ZERO_STANDARD_GC_LONG_MANUAL_CODES.has(String(productCode || "").trim().toUpperCase());

        if (isGcLongManualZeroStandard) {
            standardOutput = 0;
            standardVersionId = null;
            machineStandardId = null;
            productStandardId = Number(products[0].id) || null;
        } else {
            // Cắt/Lồng: the worker's explicit choice (operation_type) is authoritative when given, so a
            // manual report without a machine resolves. With a machine, the resolver rejects a choice
            // that contradicts the machine master (GC_WORK_TYPE_MISMATCH); a machine without a configured
            // type is rejected (GC_WORK_TYPE_UNRESOLVED). Nothing is inferred from the machine-code prefix.
            const explicitGcWorkType = processCode === "GC" ? gcWorkTypeFromOperationType(operationType) : null;
            const machineGcWorkType = processCode === "GC" && normalizedOperationMode === "MACHINE"
                ? gcWorkTypeLabel(machines[0]?.gc_work_type)
                : null;
            const normalizedGcWorkType = explicitGcWorkType || machineGcWorkType;
            const standardWorkType = normalizedGcWorkType;
            const snapshotMatches = resolvedStandardSnapshot
                && resolvedStandardSnapshot.value
                && Number(resolvedStandardSnapshot.processId) === Number(processId)
                && String(resolvedStandardSnapshot.productCode || '').trim() === normalizedProductName
                && String(resolvedStandardSnapshot.workDate || '').slice(0, 10) === String(workDate || '').slice(0, 10)
                && String(resolvedStandardSnapshot.operationMode || '').toUpperCase() === normalizedOperationMode
                && String(resolvedStandardSnapshot.workType || '') === String(standardWorkType || '');
            const resolvedStandard = snapshotMatches ? resolvedStandardSnapshot.value : await resolveStandard({
                processId,
                productCode: normalizedProductName,
                machineId: normalizedOperationMode === "MACHINE" ? (machines[0]?.id || null) : null,
                machineCode: normalizedOperationMode === "MACHINE" ? (machines[0]?.machine_code || null) : null,
                workDate,
                operationMode: normalizedOperationMode,
                workType: standardWorkType
            });
            standardOutput = Number(resolvedStandard.standardOutput);
            standardVersionId = resolvedStandard.standardVersionId;
            machineStandardId = resolvedStandard.machineStandardId;
            productStandardId = resolvedStandard.productStandardId;
        }

        const encodedScopeError = validateEncodedGcMachineProduct({ processCode: products[0].process_code, productCode, machineCode: machineCode || normalizedMachineNo, isAutomatic: machines[0]?.is_automatic || 0, operationMode: normalizedOperationMode, machineGcWorkType: machines[0]?.gc_work_type });
        if (encodedScopeError && !legacyApprovedWithoutMachine) errors.product_name = encodedScopeError;

        if (ttOk !== undefined && actualOutput !== undefined && !isGcLongManualZeroStandard && !skipActualOutputValidation) {
            const { calculateActualOutput } = require("../utils/outputCalculation");
            const explicitK2 = processCode === 'K2' && shortageHours(extraData).present;
            const expected = explicitK2 ? Number(ttOk) + countedNg(authoritativeDefects) : calculateActualOutput({ ttOk, defects: authoritativeDefects });
            if (explicitK2 && Number(ttNg) !== countedNg(authoritativeDefects)) errors.tt_ng = 'NG Kiểm 2 không khớp danh mục lỗi được tính';
            if (Math.abs(Number(actualOutput) - expected) > 0.02) errors.actual_output = "Sản lượng thực tế phải bằng TT OK cộng toàn bộ NG";
        }
        }
    }
    }

    if (defectIds.length && validDefectRows.length !== defectIds.length) errors.defects = "Có loại lỗi không tồn tại hoặc không thuộc công đoạn đã chọn";
    if (deductionIds.length && validDeductionRows.length !== deductionIds.length) errors.deductions = "Có loại thời gian trừ không tồn tại hoặc không thuộc công đoạn đã chọn";

    return { assignmentForbidden: !isStandaloneNonProductProcess && !assignments.length, valid: Object.keys(errors).length === 0, errors, machineCode, productCode, standardOutput, standardVersionId, machineStandardId, productStandardId, authoritativeDefects, isNonProductWork, processCode };
};

module.exports = { validateMasterData };
