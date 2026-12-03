exports.resolveByMachineAndProduct = async (processId, machineCode, productCode, workDate) => {
    const { resolveStandard } = require('./standardResolutionService');
    const requestedProductCode = String(productCode || '').trim();
    const resolved = await resolveStandard({ processId, machineCode, productCode: requestedProductCode, workDate });
    return {
        product_standard_id: resolved.productStandardId,
        standard_version_id: resolved.standardVersionId,
        machine_standard_id: resolved.machineStandardId,
        process_id: resolved.processId,
        product_code: resolved.productCode,
        machine_id: resolved.machineId || null,
        machine_code: resolved.machineCode || machineCode,
        standard_time_seconds: resolved.standardTimeSeconds,
        machine_standard_output: resolved.machineStandardId ? resolved.standardOutput : null,
        default_standard_output: resolved.machineStandardId ? null : resolved.standardOutput,
        resolved_output_per_hour: resolved.standardOutput,
        standard_source: resolved.machineStandardId ? resolved.source : 'DEFAULT',
    };
};
