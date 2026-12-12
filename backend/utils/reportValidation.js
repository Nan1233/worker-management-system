const { validProcessQuantity, quantityUnits } = require('../../shared/productionMetricPrimitives.cjs');
const { validateK2Hours } = require('../../shared/inspectionK2Workbook.cjs');
const { calculateActualOutput } = require('./outputCalculation');
const { normalizeTrainingPercent } = require('./trainingPercent');
const { getProcessMachinePolicy } = require('../domain/processMachinePolicy');
const { getVietnamDateKey } = require('./dateKey');
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_SHIFTS = new Set(["A", "B", "C", "D", "Ca 1", "Ca 2", "Ca 3"]);
const EPSILON = 0.02;
const MAX_TOTAL_TIME_HOURS = 12;
const ZERO_STANDARD_LONG_WORK_CODES = new Set(["XUATNHAP", "KTCD", "TAIPP"]);

const normalizeWorkCode = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const isImplicitGcNonProductWork = (payload = {}) => {
    // Require the canonical process identity, not a client-supplied process_code.
    if (getProcessMachinePolicy(payload.process_id).code !== 'GC') return false;
    const workType = normalizeWorkCode(payload.work_type || payload.workType || payload.extra_data?.work_type || payload.extra_data?.workType);
    if (!ZERO_STANDARD_LONG_WORK_CODES.has(workType)) return false;
    if (String(payload.product_name || '').trim() || String(payload.machine_no || '').trim()) return false;
    if (String(payload.operation_mode || payload.execution_method || '').trim().toUpperCase() === 'MACHINE') return false;
    if (Array.isArray(payload.machine_lines) && payload.machine_lines.length) return false;
    if (Array.isArray(payload.machines) && payload.machines.length) return false;
    return true;
};


const parseHoursValue = (value) => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : Number.NaN;
    const normalized = String(value ?? '').trim().toLowerCase().replace(',', '.');
    if (!normalized) return 0;

    const hourMinuteMatch = normalized.match(/^(\d{1,3})\s*(?:h|g|:)\s*(\d{1,2})$/);
    if (hourMinuteMatch) {
        const hours = Number(hourMinuteMatch[1]);
        const minutes = Number(hourMinuteMatch[2]);
        if (minutes > 59) return Number.NaN;
        return hours + minutes / 60;
    }

    const hourOnlyMatch = normalized.match(/^(\d{1,3})\s*(?:h|g)$/);
    if (hourOnlyMatch) return Number(hourOnlyMatch[1]);

    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
};

const finiteNumber = (value, field, errors, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) => {
    const numberValue = parseHoursValue(value);
    if (!Number.isFinite(numberValue) || numberValue < min || numberValue > max) {
        errors[field] = `${field} phải là số từ ${min} đến ${max}`;
        return 0;
    }
    return numberValue;
};

const normalizeDetails = (items, idField, valueField, label, errors, decimalQuantity = false) => {
    if (!Array.isArray(items)) {
        errors[label] = `${label} phải là danh sách`;
        return [];
    }

    const merged = new Map();
    const anonymous = [];

    for (const [index, item] of items.entries()) {
        const typeId = Number(item?.[idField] || 0);
        const typeName = String(item?.defect_name || item?.deduction_name || "").trim();

        let rawValue = item?.[valueField];
        let valueUnit = "hours";
        if (rawValue === undefined || rawValue === null || rawValue === "") {
            if (valueField === "hours" && item?.minutes !== undefined) {
                rawValue = item.minutes;
                valueUnit = "minutes";
            } else if (item?.value !== undefined) {
                rawValue = item.value;
            } else {
                rawValue = 0;
            }
        }
        let value = Number(rawValue);
        if (valueUnit === "minutes" && Number.isFinite(value)) value /= 60;

        if ((!Number.isInteger(typeId) || typeId <= 0) && !typeName) {
            errors[`${label}.${index}.${idField}`] = `Loại ${label} không hợp lệ`;
            anonymous.push({ ...item, [idField]: typeId, [valueField]: Number.isFinite(value) ? value : 0 });
            continue;
        }

        if (!Number.isFinite(value) || value < 0) {
            errors[`${label}.${index}.${valueField}`] = `${valueField} không được âm`;
            continue;
        }

        const key = typeId > 0 ? `id:${typeId}` : `name:${typeName.toUpperCase()}`;
        const existing = merged.get(key);
        if (existing) {
            existing[valueField] = decimalQuantity ? (Math.round(existing[valueField] * 100) + Math.round(value * 100)) / 100 : existing[valueField] + value;
        } else {
            merged.set(key, { ...item, [idField]: typeId, [valueField]: value });
        }
    }

    return [...merged.values(), ...anonymous].filter((item) => item[valueField] > 0);
};

const finiteMinutes = (hours) => Math.round((Number(hours) || 0) * 60);

const validateProductionReport = (payload = {}, options = {}) => {
    const errors = {};
    const workDate = String(payload.work_date || '').slice(0, 10);
    const parsedDate = DATE_PATTERN.test(workDate) ? new Date(`${workDate}T00:00:00Z`) : null;
    const productCodeForPolicy = String(payload.product_name || '').split(',')[0].trim().toUpperCase();
    const processCodeForPolicy = String(payload.process_code || payload.extra_data?.process_code || '').trim().toUpperCase();
    const isGcProcessForPolicy = processCodeForPolicy === 'GC' || getProcessMachinePolicy(payload.process_id).code === 'GC';
    const workTypeForPolicy = normalizeWorkCode(payload.work_type || payload.workType || payload.extra_data?.work_type || payload.extra_data?.workType);
    const productWorkCode = normalizeWorkCode(productCodeForPolicy);
    const isGcNonProductWork = isImplicitGcNonProductWork(payload);
    const isNonProductWork = Number(payload.process_id) === 60006 || Number(payload.process_id) === 30002 ||
        String(payload.process_code || payload.extra_data?.process_code || '').trim().toUpperCase() === 'CVK' ||
        payload.extra_data?.non_product_work === true || payload.non_product_work === true ||
        isGcNonProductWork;
    // Non-product work such as Xuất nhập can be selected inside a parent
    // process (e.g. GC/Cắt-Lồng), so process_code may identify the parent
    // rather than CVK. Recognize the explicit work-type code independently
    // from the parent process policy; otherwise standard_output=0 is rejected.
    const isZeroStandardLongWork = (
        ZERO_STANDARD_LONG_WORK_CODES.has(productCodeForPolicy) ||
        ZERO_STANDARD_LONG_WORK_CODES.has(productWorkCode) ||
        ZERO_STANDARD_LONG_WORK_CODES.has(workTypeForPolicy)
    ) &&
        (String(payload.operation_type || '').trim().toUpperCase() === 'LONG' || isGcProcessForPolicy || ZERO_STANDARD_LONG_WORK_CODES.has(workTypeForPolicy)) &&
        Number(payload.process_id) !== 60006;
    const isMachineReport = String(payload.operation_mode || payload.execution_method || '').trim().toUpperCase() === 'MACHINE' ||
        (Array.isArray(payload.machine_lines) && payload.machine_lines.length > 0);
    // Gia công (GC) nhiều/một máy lấy thời gian làm việc từ machine_lines[].machine_time_hours
    // (xem machineLineValidationService.js, giới hạn 0 < hours <= 12 mỗi máy) thay vì
    // actual_time/total_time/deduction_time cấp báo cáo. Frontend cố ý gửi 3 trường này = 0
    // cho luồng này (processReportSubmission.ts: isGiaCongMachine; ProcessPage.tsx:
    // usesGiaCongMachineAccounting ẩn trường và bỏ kiểm tra actualTime > 0 phía client).
    // Chỉ GC mới được miễn kiểm tra actual_time > 0; các công đoạn máy khác (Mài, Đo, Ép,
    // Cán, Kiểm 1/2) vẫn luôn thu thập actual_time từ công nhân nên không bị ảnh hưởng.
    const isGiaCongMachineReport = getProcessMachinePolicy(payload.process_id).code === 'GC' &&
        Array.isArray(payload.machine_lines) && payload.machine_lines.length > 0;

    if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0,10) !== workDate) {
        errors.work_date = 'Ngày làm việc không hợp lệ';
    } else {
        // Both sides are UTC midnights of calendar dates: "today" is the Vietnam date, not the server's.
        const today = new Date(`${getVietnamDateKey()}T00:00:00Z`);
        if (parsedDate > today) errors.work_date = 'Không được nhập báo cáo cho ngày tương lai';

        const maxBackDays = Number(options.maxBackDays ?? 14);
        if (Number.isFinite(maxBackDays) && maxBackDays >= 0 && options.enforceBackDate !== false) {
            const oldest = new Date(today);
            oldest.setUTCDate(oldest.getUTCDate() - maxBackDays);
            if (parsedDate < oldest) errors.work_date = `Chỉ được nhập báo cáo trong ${maxBackDays} ngày gần nhất`;
        }
    }

    const shift = String(payload.shift || '').trim();
    if (!shift) errors.shift = 'Thiếu ca làm việc';
    else if (!ALLOWED_SHIFTS.has(shift)) errors.shift = 'Ca làm việc không hợp lệ';

    const quantityPolicy = getProcessMachinePolicy(payload.process_id).code;
    // Canonical/legacy numeric identity is authoritative. Code-only snapshots
    // can identify EP when no known numeric identity is available.
    const quantityProcess = quantityPolicy || (processCodeForPolicy === 'EP' ? 'EP' : quantityPolicy);
    const ep = quantityProcess === 'EP';
    const missing = value => value == null || (typeof value === 'string' && value.trim() === '');
    // This is a write validator, not a historical read normalizer. Pending edits
    // are validated against the caller's merged stored report plus patch.
    // Never replace absent required EP values with zero in normalized data.
    const reportNumber = (field, limits) => {
        if (ep && missing(payload[field])) {
            errors[field] = 'Thiếu dữ liệu bắt buộc của Ép';
            return null;
        }
        return finiteNumber(payload[field], field, errors, limits);
    };
    const totalTime = reportNumber('total_time', { max: MAX_TOTAL_TIME_HOURS });
    const deductionTime = reportNumber('deduction_time', { max: MAX_TOTAL_TIME_HOURS });
    const actualTime = reportNumber('actual_time', { max: MAX_TOTAL_TIME_HOURS });
    const standardOutput = isNonProductWork || isZeroStandardLongWork
        ? reportNumber('standard_output', { max: 100000000 })
        : reportNumber('standard_output', { min: Number.MIN_VALUE, max: 100000000 });
    const actualOutput = reportNumber('actual_output', { max: 100000000 });
    const ttOk = reportNumber('tt_ok', { max: 100000000 });
    const ttNg = reportNumber('tt_ng', { max: 100000000 });
    for (const field of ['actual_output','tt_ok','tt_ng']) {
        const value=payload[field];
        if ((ep || (value != null && value !== '')) && !validProcessQuantity(value,quantityProcess)) errors[field]='Sản lượng không hợp lệ (Cán tối đa 2 chữ số thập phân, công đoạn khác số nguyên)';
    }
    for (const [index,item] of (Array.isArray(payload.defects)?payload.defects:[]).entries()) {
        const rawQuantity = ep
            ? (item && Object.prototype.hasOwnProperty.call(item,'quantity') ? item.quantity : item?.value)
            : item?.quantity ?? item?.value ?? 0;
        if (!validProcessQuantity(rawQuantity,quantityProcess)) errors['defects.'+index+'.quantity']='Số lượng NG không hợp lệ';
    }

    if (ep && !['actual_output','tt_ok','tt_ng'].some(field=>errors[field]) && actualOutput !== ttOk + ttNg) {
        errors.actual_output = 'Sản lượng thực tế phải bằng TT OK cộng TT NG';
    }
    if (!isGiaCongMachineReport && actualTime !== null && actualTime <= 0) errors.actual_time = 'Thời gian làm thực tế phải lớn hơn 0';
    if (!isNonProductWork && (!Array.isArray(payload.machine_lines) || payload.machine_lines.length === 0) && ttOk + ttNg <= 0) {
        errors.tt_ok = 'Phải nhập sản lượng OK hoặc NG lớn hơn 0';
    }
    if (totalTime > MAX_TOTAL_TIME_HOURS) errors.total_time = 'Tổng thời gian không được vượt quá 12 giờ';
    const k2 = getProcessMachinePolicy(payload.process_id).code === 'K2' ? validateK2Hours(payload) : {legacy:true,valid:true};
    const explicitK2 = !k2.legacy;
    if (!k2.valid) errors.extra_data = 'Thiếu sản lượng Kiểm 2 hoặc thời gian V-F không hợp lệ';
    // Explicit K2 has exactly one machine line. Its V/W/E must agree with
    // the parent; authoritative deduction and defect identities are resolved below
    // in the machine-line service, not from untrusted client labels.
    if (explicitK2 && isMachineReport) {
        const lines = payload.machine_lines;
        if (!Array.isArray(lines) || lines.length !== 1) {
            errors.machine_lines = 'Kiểm 2 yêu cầu đúng một dòng máy';
        } else {
            const line = lines[0] || {};
            const sameHours = (value, expected) => value !== null && value !== undefined && value !== '' &&
                Number.isFinite(Number(value)) && Math.abs(Number(value) - expected) <= EPSILON;
            if (!sameHours(line.machine_time_hours, totalTime) ||
                !sameHours(line.actual_time_hours, actualTime) ||
                !sameHours(line.deduction_time_hours, deductionTime)) {
                errors.machine_lines = 'Giờ máy Kiểm 2 phải khớp V, W và E của báo cáo';
            }
        }
    }
    const hasStoredGcParentTime = options.allowStoredGcParentTime === true
        && isGiaCongMachineReport && actualTime === 0;
    if (!explicitK2 && !hasStoredGcParentTime && totalTime !== null && actualTime !== null && deductionTime !== null && Math.abs(totalTime - (actualTime + deductionTime)) > EPSILON) {
        errors.total_time = 'Tổng thời gian phải bằng thời gian làm thực tế cộng thời gian trừ';
    }
    const rawDefects = payload.defects || [];
    // Invalid EP detail values must not enter the legacy normalizer, which
    // defaults missing quantities to zero. Preserve the validation error.
    const safeDefects = ep && Array.isArray(rawDefects) ? rawDefects.filter((item,index)=>!errors['defects.'+index+'.quantity']) : rawDefects;
    const defects = normalizeDetails(safeDefects, 'defect_type_id', 'quantity', 'defects', errors, quantityProcess === 'CAN');
    // GC machine-line reports validate output per machine/product in
    // machineLineValidationService; never apply the parent single-product formula.
    const canQuantitiesValid = quantityProcess === "CAN" && ["actual_output","tt_ok","tt_ng"].every(field => !errors[field]) && !Object.keys(errors).some(key => key === "defects" || key.startsWith("defects."));
    if (!isMachineReport && !isGiaCongMachineReport && options.skipActualOutputFormula !== true) {
        const expectedActualOutput = explicitK2 ? ttOk + ttNg : calculateActualOutput({ ttOk, defects });
        const mismatch = quantityProcess === "CAN"
            ? canQuantitiesValid && quantityUnits(actualOutput,"CAN") !== quantityUnits(ttOk,"CAN") + defects.reduce((sum,item)=>sum+quantityUnits(item.quantity,"CAN"),0)
            : Math.abs(actualOutput - expectedActualOutput) > EPSILON;
        if (mismatch) {
            errors.actual_output = 'Sản lượng thực tế phải bằng TT OK cộng toàn bộ NG';
        }
    }

    let deductions = normalizeDetails(payload.deductions || [], 'deduction_type_id', 'hours', 'deductions', errors);

    const deductionTotal = deductions.reduce((sum, item) => sum + item.hours, 0);

    const defectTotal = defects.reduce((sum, item) => sum + item.quantity, 0);
    const normalizedDeductionTotal = deductions.reduce((sum, item) => sum + item.hours, 0);

    const defectMismatch = quantityProcess === "CAN"
        ? canQuantitiesValid && defects.reduce((sum,item)=>sum+quantityUnits(item.quantity,"CAN"),0) !== quantityUnits(ttNg,"CAN")
        : Math.abs(defectTotal - ttNg) > EPSILON;
    if (!explicitK2 && !isMachineReport && (!ep || !errors.tt_ng) && defectMismatch) {
        errors.tt_ng = 'TT NG phải bằng tổng số lượng trong chi tiết lỗi';
    }

    // Explicit K2 totals are verified against server-resolved catalogue
    // identities in validateMasterData and validateChildTotals, never client names.
    if (explicitK2 && Math.abs(actualOutput - ttOk - ttNg) > EPSILON) errors.actual_output = 'TT phải bằng OK cộng NG được tính';
    if (!(explicitK2 && isMachineReport && deductions.length === 0) && Math.abs(finiteMinutes(normalizedDeductionTotal) - finiteMinutes(deductionTime)) > 1) {
        errors.deduction_time = 'Thời gian trừ phải bằng tổng thời gian trong chi tiết khấu trừ';
    }

    return {
        valid: Object.keys(errors).length === 0,
        errors,
        normalized: {
            ...payload,
            work_date: workDate,
            shift,
            machine_no: String(payload.machine_no || '').trim() || null,
            product_name: String(payload.product_name || '').trim() || null,
            note: String(payload.note || '').trim().slice(0, 1000),
            client_request_id: String(payload.client_request_id || '').trim().slice(0, 64) || null,
            training_percent: normalizeTrainingPercent(payload.training_percent, 100),
            total_time: totalTime,
            deduction_time: deductionTime,
            actual_time: actualTime,
            standard_output: standardOutput,
            actual_output: actualOutput,
            tt_ok: ttOk,
            tt_ng: ttNg,
            defects,
            deductions
        }
    };
};

module.exports = { validateProductionReport, isImplicitGcNonProductWork, EPSILON, MAX_TOTAL_TIME_HOURS };