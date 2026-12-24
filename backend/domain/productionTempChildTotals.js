'use strict';
const {shortageHours,countedNg}=require('../../shared/inspectionK2Workbook.cjs');
const {validProcessQuantity,quantityUnits}=require('../../shared/productionMetricPrimitives.cjs');

const validateChildTotals = (data, defects, deductions) => {
    const k2 = Number(data?.process_id) === 5 ? shortageHours(data.extra_data) : {present:false,valid:true};
    if (!k2.valid || (k2.present && (!validProcessQuantity(data.tt_ng,'K2') || defects.some(item=>!validProcessQuantity(item.quantity,'K2'))))) {
        throw Object.assign(new Error('Dữ liệu NG Kiểm 2 không hợp lệ'),{status:422,code:'NG_DETAIL_QUANTITY_INVALID',isPublic:true});
    }
    const can = Number(data?.process_id) === 8;
    if (can && (!validProcessQuantity(data.tt_ng ?? 0, "CAN") || defects.some(item => !validProcessQuantity(item.quantity, "CAN")))) throw Object.assign(new Error("Dữ liệu NG Cán không hợp lệ"), {status:422,code:"NG_DETAIL_QUANTITY_INVALID",isPublic:true});
    const expectedNg = can ? quantityUnits(data.tt_ng ?? 0, "CAN") / 100 : Math.max(0, Math.trunc(Number(data?.tt_ng || 0) || 0));
    const actualNg = can ? defects.reduce((sum,item) => sum + quantityUnits(item.quantity, "CAN"), 0) / 100 : k2.present ? countedNg(defects) : defects.reduce((sum, item) => sum + Math.max(0, Math.trunc(Number(item.quantity) || 0)), 0);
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
