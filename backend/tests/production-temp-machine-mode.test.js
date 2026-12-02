'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { machineModeError, sendValidationError } = require('../controllers/productionTempControllerUtils');

const check = (mode, overrides = {}) => machineModeError({
    machinePolicy: { mode, code: 'K1' },
    operationMode: 'MACHINE', rawMachineLines: [], normalizedMachineNo: '',
    ...overrides
});

test('machine mode preserves create and edit wording and exemption', () => {
    assert.equal(check('MANUAL_ONLY', { isCreate: true, isNonProductWorkWithinProcess: true }), null);
    assert.equal(check('MANUAL_ONLY', { isNonProductWorkWithinProcess: true }).errors.machine_no, 'Không được chọn máy');
    assert.equal(check('MANUAL_ONLY', { isCreate: true }).errors.machine_no, 'Không được chọn máy cho công đoạn này');
    assert.equal(check('MULTI_MACHINE_REQUIRED', { isCreate: true }).errors.machine_lines, 'Vui lòng chọn từ 1 đến 4 máy và nhập dữ liệu riêng từng máy');
    assert.equal(check('MULTI_MACHINE_REQUIRED').errors.machine_lines, 'Vui lòng chọn từ 1 đến 4 máy');
    assert.equal(check('MANUAL_OR_SINGLE_MACHINE', { rawMachineLines: [{}] }), null);
    assert.equal(check('MANUAL_OR_SINGLE_MACHINE', { rawMachineLines: [{}, {}] }).errors.machine_lines, 'Chỉ được chọn một máy hoặc làm tay');
    assert.equal(check('MULTI_MACHINE_OPTIONAL'), null);
});

test('validation response preserves HTTP status and payload', () => {
    const res = { status: status => ({ json: body => ({ status, body }) }) };
    const errors = { machine_no: 'invalid' };
    assert.deepEqual(sendValidationError(res, 'message', errors), {
        status: 422, body: { success: false, message: 'message', errors }
    });
});
