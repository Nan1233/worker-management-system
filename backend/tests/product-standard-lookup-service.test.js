'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const lookup = require('../services/productStandardLookupService');

async function withResolver(resolveStandard, run) {
    const original = Module._load;
    Module._load = function (request, parent, ...rest) {
        if (request === './standardResolutionService' && parent?.filename.endsWith('productStandardLookupService.js')) {
            return { resolveStandard };
        }
        return original.call(this, request, parent, ...rest);
    };
    try { return await run(); } finally { Module._load = original; }
}

const base = { productStandardId: 7, standardVersionId: 8, processId: 1, productCode: 'GFM', standardOutput: 510 };

test('machine lookup preserves resolver arguments and response contract', async () => {
    await withResolver(async input => {
        assert.deepEqual(input, { processId: 1, machineCode: 'ML5', productCode: 'GFM', workDate: '2026-12-01' });
        return { ...base, machineStandardId: 9, machineId: 10, machineCode: 'ML5', standardTimeSeconds: 7.0588, source: 'MACHINE_STANDARD' };
    }, async () => {
        assert.deepEqual(await lookup.resolveByMachineAndProduct(1, 'ML5', ' GFM ', '2026-12-01'), {
            product_standard_id: 7, standard_version_id: 8, machine_standard_id: 9,
            process_id: 1, product_code: 'GFM', machine_id: 10, machine_code: 'ML5',
            standard_time_seconds: 7.0588, machine_standard_output: 510, default_standard_output: null,
            resolved_output_per_hour: 510, standard_source: 'MACHINE_STANDARD',
        });
    });
});

test('default lookup retains null machine identity and default output mapping', async () => {
    await withResolver(async () => ({ ...base, machineStandardId: null, standardTimeSeconds: null }), async () => {
        assert.deepEqual(await lookup.resolveByMachineAndProduct(1, 'ML5', 'GFM', '2026-12-01'), {
            product_standard_id: 7, standard_version_id: 8, machine_standard_id: null,
            process_id: 1, product_code: 'GFM', machine_id: null, machine_code: 'ML5',
            standard_time_seconds: null, machine_standard_output: null, default_standard_output: 510,
            resolved_output_per_hour: 510, standard_source: 'DEFAULT',
        });
    });
});

test('resolver failures propagate unchanged without fallback', async () => {
    const error = Object.assign(new Error('conflict'), { status: 422, code: 'STANDARD_EFFECTIVE_RANGE_CONFLICT' });
    await withResolver(async () => { throw error; }, async () => {
        await assert.rejects(lookup.resolveByMachineAndProduct(1, 'ML5', 'GFM', '2026-12-01'), actual => actual === error);
    });
});
