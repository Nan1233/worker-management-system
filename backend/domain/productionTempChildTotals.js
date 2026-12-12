'use strict';
const { quantityUnits } = require('../../shared/productionMetricPrimitives.cjs');
const { shortageHours, countedNg } = require('../../shared/inspectionK2Workbook.cjs');

const validateChildTotals = (data, defects, deductions) => {
    const policyCode = require('./processMachinePolicy').getProcessMachinePolicy(data?.process_id).code;
    const codeFromInput = policyCode || String(data?.process_code || '').trim().toUpperCase();
    const can = codeFromInput === 'CAN';
    const ep = codeFromInput === 'EP';
    const strict = ['CAN','EP','XLBV','SX3'].includes(codeFromInput);
    if (strict) {
        const { validProcessQuantity } = require('../../shared/productionMetricPrimitives.cjs');
        const code = can ? 'CAN' : 'EP';
        if (!validProcessQuantity(ep ? data.tt_ng : (data.tt_ng ?? 0), code) || defects.some(item => !validProcessQuantity(item.quantity, code))) {
            throw Object.assign(new Error('Số lượng NG không hợp lệ'), {status:422,code:'NG_DETAIL_QUANTITY_INVALID',isPublic:true});
        }
    }
    const expectedNg = ep ? quantityUnits(data.tt_ng, 'EP') : can ? quantityUnits(data.tt_ng ?? 0,'CAN')/100 : Math.max(0, Math.trunc(Number(data?.tt_ng || 0) || 0));
    const actualNg = ep ? defects.reduce((sum,item)=>sum+quantityUnits(item.quantity,'EP'),0) : can ? defects.reduce((sum,item)=>sum+quantityUnits(item.quantity,'CAN'),0)/100 : Number(data?.process_id) === 5 && shortageHours(data.extra_data).present ? countedNg(defects) : defects.reduce((sum, item) => sum + Math.max(0, Math.trunc(Number(item.quantity) || 0)), 0);
    if (ep && !Number.isSafeInteger(actualNg)) {
        throw Object.assign(new Error('Tổng chi tiết NG không hợp lệ'), {status:422,code:'NG_DETAIL_QUANTITY_INVALID',isPublic:true});
    }
    if (expectedNg !== actualNg) {
        console.warn("[KTC][REPORT] child totals rejected", JSON.stringify({
            code: "NG_DETAIL_TOTAL_MISMATCH",
            process_id: Number(data?.process_id) || null,
            process_code: data?.process_code || null,
            expected_ng: expectedNg,
            actual_ng: actualNg,
            defect_rows: defects.length
        }));
        const error = new Error(`Chi tiết NG (${actualNg}) không khớp TT NG (${expectedNg})`);
        error.status = 422; error.code = "NG_DETAIL_TOTAL_MISMATCH"; error.isPublic = true; error.details = { expected: expectedNg, actual: actualNg }; throw error;
    }
    const expectedMinutes = Math.round((Number(data?.deduction_time || 0) || 0) * 60);
    const actualMinutes = Math.round(deductions.reduce((sum, item) => sum + (Number(item.hours) || 0), 0) * 60);
    // The form stores 70 minutes as 1.17 hours while the canonical detail is
    // 70/60 = 1.166666... . Compare rounded minutes, not raw decimals.
    if (Math.abs(expectedMinutes - actualMinutes) > 1) {
        console.warn("[KTC][REPORT] child totals rejected", JSON.stringify({
            code: "DEDUCTION_DETAIL_TOTAL_MISMATCH",
            process_id: Number(data?.process_id) || null,
            process_code: data?.process_code || null,
            expected_minutes: expectedMinutes,
            actual_minutes: actualMinutes
        }));
        const error = new Error(`Chi tiết trừ giờ (${actualMinutes} phút) không khớp tổng trừ giờ (${expectedMinutes} phút)`);
        error.status = 422; error.code = "DEDUCTION_DETAIL_TOTAL_MISMATCH"; error.isPublic = true; error.details = { expectedMinutes, actualMinutes }; throw error;
    }
};

module.exports = { validateChildTotals };
