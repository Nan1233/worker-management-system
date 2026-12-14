const { parseJsonArray: parseStoredDeductions } = require('./machineAccountingJson');
const defaultQuery = (sql, params = []) => {
    // Lazy-load the real database only when the runtime validator is used.
    // Tests that inject a query function therefore do not open DB handles or
    // require mysql2, which keeps the Node test runner deterministic.
    const db = require("../config/db");
    return db.promise().query(sql, params).then(([rows]) => rows);
};

const normalizeCode = (value) => String(value || "").trim();
const normalizeDefectName = (value) => String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/Đ/g, "D")
    .replace(/[^A-Z0-9]+/g, "")
    .trim();
const { validateEncodedGcMachineProduct } = require("../utils/productMachineEligibility");
const { queryWithOptionalGcWorkType } = require("../utils/gcMachineWorkType");
const { createStandardResolver } = require("./standardResolutionService");
const { calculateProductionOutput } = require("../../shared/productionOutput.cjs");
const { shortageHours, validateK2Hours, countedNg } = require("../../shared/inspectionK2Workbook.cjs");
const { validProcessQuantity, quantityUnits } = require('../../shared/productionMetricPrimitives.cjs');
const { getProcessMachinePolicy } = require("../domain/processMachinePolicy");
const {canInterval,canProductionInterval}=require('../domain/canParticipationPolicy');

const createMachineLineValidator = ({ query = defaultQuery, standardResolver: injectedStandardResolver = null } = {}) => {
    return async ({ processId, machineLines, operationMode = null, maxMachines = 4, workDate, allowZeroQuantity = false, report = null, storedCanReport = null }) => {
        // Never share resolved standards or warm maps between worker requests.
        const standardResolver = injectedStandardResolver || createStandardResolver({ query });
        // An empty machine-line list is valid when there is no machine data to
        // validate. The caller decides whether a process requires a machine.
        // This is important for edit flows: the update model may pass an empty
        // machine_lines array for a manual report, even when the parent report
        // still has operation metadata.
        if (!Array.isArray(machineLines) || machineLines.length === 0) {
            return { valid: true, lines: [], totals: null, errors: {} };
        }

        const errors = {};
        const quantityProcess = getProcessMachinePolicy(processId).code;
        const k2 = getProcessMachinePolicy(processId).code === 'K2' && report
            ? shortageHours(report.extra_data) : { present: false, valid: true };
        if (!k2.valid || (k2.present && (!validateK2Hours(report).valid || machineLines.length !== 1))) {
            return { valid: false, lines: [], totals: null, errors: { machine_lines: 'Hợp đồng giờ Kiểm 2 không hợp lệ' } };
        }
        // DO is single-machine even when an edit caller supplies a generic limit.
        const effectiveMaxMachines = ['CAN','EP'].includes(quantityProcess) ? 1 : ['XLBV','SX3'].includes(quantityProcess) ? 0 : ['DO','K1','K2'].includes(quantityProcess) ? 1 : maxMachines;
        if (machineLines.length > effectiveMaxMachines) {
            errors.machine_lines = `Chỉ được chọn tối đa ${effectiveMaxMachines} máy`;
            return { valid: false, lines: [], totals: null, errors };
        }

        // MAI allows the same physical machine on multiple rows: a worker may
        // finish one product code and then switch to another on that machine.
        // Keep each run as a separate line so its product, quantities and time
        // remain attributable; totals below sum every run's machine_time_hours.

        // IMPORTANT for Cloudflare Workers + TiDB:
        // Do not query defect_types once per selected defect. When a worker
        // selects many NG types, the old code could perform 3-4 queries per
        // defect and exceed the Worker subrequest limit before the report was
        // persisted. Load the process master once and resolve everything from
        // memory afterwards.
        // Reject malformed quantities before normalization or custom category writes.
        // Blank quantities are treated as zero for untouched legacy form fields.
        for (let index = 0; index < machineLines.length; index += 1) {
            const line = machineLines[index] || {};
            const validQuantity = (value) => {
                if (value == null || (typeof value === "string" && !value.trim())) return quantityProcess !== 'EP';
                if (typeof value !== "number" && typeof value !== "string") return false;
                return validProcessQuantity(value,quantityProcess);
            };
            if (["CAN","EP"].includes(quantityProcess)) {
                const validHours = value => (typeof value === "number" || (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim()))) && Number.isFinite(Number(value)) && Number(value) >= 0;
                const missingActual = line.actual_time_hours == null || (typeof line.actual_time_hours === "string" && line.actual_time_hours.trim() === "");
                if (quantityProcess === "EP" ? !validHours(line.actual_time_hours) : (missingActual ? !validHours(line.machine_time_hours) : !validHours(line.actual_time_hours))) {
                    errors[`machine_lines.${index}.actual_time_hours`] = `Giờ thực tế ${quantityProcess === "EP" ? "Ép" : "Cán"} không hợp lệ`;
                }
                if (quantityProcess === "EP" && (!validHours(line.machine_time_hours) || !validHours(line.deduction_time_hours))) {
                    errors[`machine_lines.${index}.machine_time_hours`] = "Ép: thiếu giờ máy hoặc khấu trừ máy hợp lệ";
                }
                let details = line.deductions;
                if (details == null) {
                    try {
                        const stored = line.deductions_json;
                        details = stored == null || stored === "" ? [] : typeof stored === "string" ? JSON.parse(stored) : stored;
                    } catch {
                        details = null;
                    }
                }
                if (!Array.isArray(details) || details.some(item => !validHours(item?.hours))) {
                    errors[`machine_lines.${index}.deductions`] = `Chi tiết khấu trừ ${quantityProcess === "EP" ? "Ép" : "Cán"} phải là số giờ không âm hợp lệ`;
                }
            }
            if (!validQuantity(line.ok_quantity) || !validQuantity(line.ng_quantity)) {
                errors[`machine_lines.${index}.quantity`] = quantityProcess === "CAN" ? "OK và NG phải là kg không âm, tối đa hai chữ số thập phân" : "OK và NG phải là số nguyên không âm";
            }
            if (quantityProcess === 'EP' && Object.prototype.hasOwnProperty.call(line,'actual_quantity') && (!validQuantity(line.actual_quantity) || Number(line.actual_quantity) !== Number(line.ok_quantity) + Number(line.ng_quantity))) {
                errors[`machine_lines.${index}.actual_quantity`] = 'KQSX Ép phải bằng OK + NG';
            }
            if (Array.isArray(line.defects) && line.defects.some(item => !validQuantity(item?.quantity))) {
                errors[`machine_lines.${index}.defects`] = quantityProcess === "CAN" ? "Số lượng từng lỗi NG phải là kg không âm, tối đa hai chữ số thập phân" : "Số lượng từng lỗi NG phải là số nguyên không âm";
            }
        }
        if (Object.keys(errors).length) return { valid: false, lines: [], totals: null, errors };

        // Register explicitly named "other" categories before loading the
        // process-scoped masters so machine-line resolution cannot discard them.
        await require("./customReportCategoryService").ensureCustomReportCategories({
            processId,
            defects: machineLines.flatMap((line) => Array.isArray(line?.defects) ? line.defects : []),
            deductions: machineLines.flatMap((line) => Array.isArray(line?.deductions) ? line.deductions : []),
            query,
        });
        const rawDefectsByLine = machineLines.map((line) => {
            const defects = Array.isArray(line?.defects) ? line.defects : [];
            return defects
                .map((item) => ({
                    defect_id: Number(item?.defect_type_id || item?.defect_id) || null,
                    defect_code: normalizeCode(item?.defect_code),
                    defect_name: normalizeCode(item?.defect_name),
                    quantity: Number(item?.quantity || 0)
                }))
                .filter((item) => item.quantity > 0);
        });

        const allRawDefects = rawDefectsByLine.flat();
        let defectMaster = [];
        if (allRawDefects.length > 0) {
            defectMaster = await query(
                `SELECT id, defect_code, defect_name
                   FROM defect_types
                  WHERE process_id=? AND status='active'`,
                [processId]
            );
        }

        // Thời gian trừ cho mỗi dòng máy (line.deductions). Trước đây bị bỏ qua hoàn
        // toàn trong normalized output nên deduction_time_hours/deductions_json luôn
        // lưu 0, dù Worker đã chọn loại trừ giờ. Áp dụng cùng chiến lược batch-query
        // như defect_types ở trên: tải một lần theo processId, resolve trong bộ nhớ.
        // Khi payload không gửi lại machine_lines (ví dụ chỉ sửa trường khác), caller có
        // thể truyền lại dòng máy đã lưu trong DB để re-validate. Dòng đó mang
        // deductions_json (string hoặc đã parse) thay vì mảng deductions như payload từ
        // Worker, nên phải chấp nhận cả hai nguồn để không làm mất lại dữ liệu trừ giờ.
        const rawDeductionsByLine = machineLines.map((line) => {
            const deductions = Array.isArray(line?.deductions) ? line.deductions : parseStoredDeductions(line?.deductions_json);
            return deductions
                .map((item) => ({
                    deduction_id: Number(item?.deduction_type_id || item?.deduction_id) || null,
                    deduction_code: normalizeCode(item?.deduction_code),
                    deduction_name: normalizeCode(item?.deduction_name),
                    hours: Math.max(0, Number(item?.hours) || 0)
                }))
                .filter((item) => item.hours > 0);
        });

        const allRawDeductions = rawDeductionsByLine.flat();
        let deductionMaster = [];
        if (allRawDeductions.length > 0) {
            deductionMaster = await query(
                `SELECT id, deduction_code, deduction_name
                   FROM deduction_types
                  WHERE process_id=? AND status='active'`,
                [processId]
            );
        }

        const findUniqueDeduction = (items) => {
            if (items.length !== 1) return null;
            return items[0];
        };

        const resolveDeduction = (item) => {
            let match = null;
            if (item.deduction_id) {
                match = findUniqueDeduction(
                    deductionMaster.filter((row) => Number(row.id) === Number(item.deduction_id))
                );
            }
            if (!match && item.deduction_code) {
                const code = item.deduction_code.toUpperCase();
                match = findUniqueDeduction(
                    deductionMaster.filter((row) => normalizeCode(row.deduction_code).toUpperCase() === code)
                );
            }
            if (!match && item.deduction_name) {
                const normalizedName = normalizeDefectName(item.deduction_name);
                match = findUniqueDeduction(
                    deductionMaster.filter((row) => normalizeDefectName(row.deduction_name) === normalizedName)
                );
            }
            return match;
        };

        const findUniqueDefect = (items) => {
            if (items.length !== 1) return null;
            return items[0];
        };

        const resolveDefect = (item) => {
            let match = null;

            if (item.defect_id) {
                match = findUniqueDefect(
                    defectMaster.filter((row) => Number(row.id) === Number(item.defect_id))
                );
            }

            if (!match && item.defect_code) {
                const code = item.defect_code.toUpperCase();
                match = findUniqueDefect(
                    defectMaster.filter((row) => normalizeCode(row.defect_code).toUpperCase() === code)
                );
            }

            // Worker master-data fallbacks may generate a display code such as
            // CUT_04. Never persist/reject that synthetic code when the active
            // process master contains the same defect under a real code/name.
            if (!match && item.defect_name) {
                const name = item.defect_name.toUpperCase();
                match = findUniqueDefect(
                    defectMaster.filter((row) => normalizeCode(row.defect_name).toUpperCase() === name)
                );
            }

            // Last fallback is accent/punctuation-insensitive name matching.
            // This handles harmless master-data differences such as spacing,
            // punctuation or Vietnamese diacritics while still requiring a
            // unique active defect inside the same process.
            if (!match && item.defect_name) {
                const normalizedName = normalizeDefectName(item.defect_name);
                match = findUniqueDefect(
                    defectMaster.filter((row) => normalizeDefectName(row.defect_name) === normalizedName)
                );
            }

            return match;
        };

        // The machine master is also loaded once. This removes another
        // per-machine DB round-trip and keeps the worst-case request comfortably
        // below Cloudflare's subrequest ceiling.
        const machineRows = await queryWithOptionalGcWorkType(
            query,
            (withType) => `SELECT m.id, m.machine_code${withType ? ', m.gc_work_type' : ''}, COALESCE(m.is_automatic,0) AS is_automatic, COALESCE(m.max_workers_per_machine,1) AS max_workers_per_machine, p.process_code
               FROM machines m
               JOIN processes p ON p.id=m.process_id
              WHERE m.process_id=? AND m.status='active'`,
            [processId]
        );
        const machineByCode = new Map(
            machineRows.map((row) => [normalizeCode(row.machine_code).toUpperCase(), row])
        );

        // Subrequest budget: resolve machines/aliases/machine standards of ALL lines with three statements
        // instead of three per line. resolveStandard() falls back to its own per-line query for any key not
        // warmed, so results are identical; only the number of round trips changes.
        if (typeof standardResolver.warmUp === "function") {
            await standardResolver.warmUp({
                processId,
                workDate,
                machineRows,
                items: machineLines.map((line) => {
                    const machine = machineByCode.get(normalizeCode(line?.machine_code).toUpperCase());
                    return machine ? { machineId: machine.id, machineCode: machine.machine_code, productCode: normalizeCode(line?.product_code) } : null;
                }).filter(Boolean)
            });
        }

        const normalized = [];
        let firstMachine = null;
        let totalOk = 0;
        let totalNg = 0;
        let totalMaximum = 0;

        for (let index = 0; index < machineLines.length; index += 1) {
            const line = machineLines[index] || {};
            const machineCode = normalizeCode(line.machine_code);
            const productCode = normalizeCode(line.product_code);
            const okQuantity = Number(line.ok_quantity || 0);
            const ngQuantity = Number(line.ng_quantity || 0);
            const rawDefects = rawDefectsByLine[index];
            const normalizedDefects = [];
            const rawDeductions = rawDeductionsByLine[index];
            const normalizedDeductions = [];

            for (const item of rawDeductions) {
                const match = resolveDeduction(item);
                if (!match) {
                    errors[`machine_lines.${index}.deductions`] = `Loại trừ giờ ${item.deduction_code || item.deduction_name || item.deduction_id || ''} không tồn tại hoặc không duy nhất trong công đoạn`;
                    continue;
                }
                normalizedDeductions.push({
                    deduction_type_id: Number(match.id),
                    deduction_code: normalizeCode(match.deduction_code),
                    deduction_name: normalizeCode(match.deduction_name),
                    hours: item.hours
                });
            }
            if (normalizedDeductions.length !== rawDeductions.length) continue;

            // Worker chỉ nhập "Thời gian chạy thực tế" (actual_time_hours); "Tổng thời
            // gian" (machine_time_hours, ý nghĩa gross cho kế toán giờ máy không đổi)
            // luôn được backend tự tính lại = thực tế + trừ giờ đã resolve ở trên.
            // Không tin tưởng machine_time_hours thô do client gửi lên; fallback trừ
            // ngược chỉ áp dụng khi client cũ không gửi actual_time_hours.
            const deductionTimeHours = normalizedDeductions.reduce((sum, item) => sum + item.hours, 0);
            const rawActualTimeHours = Number(line.actual_time_hours);
            const actualTimeHours = Number.isFinite(rawActualTimeHours) && line.actual_time_hours !== undefined && line.actual_time_hours !== null && (quantityProcess !== "CAN" || String(line.actual_time_hours).trim() !== "")
                ? Math.max(0, rawActualTimeHours)
                : Math.max(0, (Number(line.machine_time_hours) || 0) - deductionTimeHours);
            const machineTimeHours = actualTimeHours + (k2.present ? k2.value : deductionTimeHours);
            if (quantityProcess === 'EP' && (Math.abs(Number(line.machine_time_hours)-machineTimeHours) > .02 || Math.abs(Math.round(Number(line.deduction_time_hours)*60)-Math.round(deductionTimeHours*60)) > 1)) {
                errors[`machine_lines.${index}.deductions`] = 'Ép: giờ máy và chi tiết khấu trừ không khớp';
                continue;
            }
            if (k2.present) {
                const same = (value, expected) => value !== null && value !== undefined && value !== '' &&
                    Number.isFinite(Number(value)) && Math.abs(Number(value) - Number(expected)) <= .02;
                if (!same(line.actual_time_hours, report.actual_time) ||
                    !same(line.machine_time_hours, report.total_time) ||
                    !same(machineTimeHours, report.total_time) ||
                    !same(line.deduction_time_hours, report.deduction_time) ||
                    !same(deductionTimeHours, report.deduction_time)) {
                    errors[`machine_lines.${index}.actual_time_hours`] = 'Giờ Kiểm 2 phải khớp V=W+F và chi tiết E';
                    continue;
                }
            }

            for (const item of rawDefects) {
                const match = resolveDefect(item);
                if (!match) {
                    errors[`machine_lines.${index}.defects`] = `Loại NG ${item.defect_code || item.defect_name || item.defect_id || ''} không tồn tại hoặc không duy nhất trong công đoạn`;
                    continue;
                }
                normalizedDefects.push({
                    defect_id: Number(match.id),
                    defect_type_id: Number(match.id),
                    defect_code: normalizeCode(match.defect_code),
                    defect_name: normalizeCode(match.defect_name),
                    quantity: item.quantity
                });
            }

            if (normalizedDefects.length !== rawDefects.length) continue;
            const calculatedNgQuantity = k2.present ? countedNg(normalizedDefects) : normalizedDefects.reduce((sum, item) => sum + item.quantity, 0);

            if (!machineCode || !productCode) {
                errors[`machine_lines.${index}`] = `Dòng máy ${index + 1} thiếu máy hoặc sản phẩm`;
                continue;
            }
            if (!Number.isFinite(actualTimeHours) || actualTimeHours <= 0 || actualTimeHours > 12) {
                errors[`machine_lines.${index}.actual_time_hours`] = `Thời gian chạy thực tế máy ${index + 1} phải lớn hơn 0 và không quá 12 giờ`;
                continue;
            }
            if (!Number.isFinite(machineTimeHours) || machineTimeHours > 12) {
                errors[`machine_lines.${index}.machine_time_hours`] = `Tổng thời gian máy ${index + 1} (thực tế + trừ) không được quá 12 giờ`;
                continue;
            }
            if (!allowZeroQuantity && okQuantity + ngQuantity <= 0) {
                errors[`machine_lines.${index}.quantity`] = `Máy ${index + 1}: phải nhập OK hoặc NG lớn hơn 0`;
                continue;
            }

            if (!validProcessQuantity(okQuantity,quantityProcess) || !validProcessQuantity(ngQuantity,quantityProcess)) {
                errors[`machine_lines.${index}.quantity`] = `OK và NG của máy ${index + 1} phải là ${quantityProcess === "CAN" ? "kg không âm, tối đa hai chữ số thập phân" : "số nguyên không âm"}`;
                continue;
            }
            if (quantityProcess === 'CAN' ? quantityUnits(ngQuantity,quantityProcess) !== normalizedDefects.reduce((sum,item)=>sum+quantityUnits(item.quantity,quantityProcess),0) : ngQuantity !== calculatedNgQuantity) {
                errors[`machine_lines.${index}.defects`] = `NG máy ${index + 1} phải bằng tổng chi tiết lỗi NG (${calculatedNgQuantity})`;
                continue;
            }

            const machine = machineByCode.get(machineCode.toUpperCase());
            if (!machine) {
                errors[`machine_lines.${index}.machine_code`] = `Máy ${machineCode} không thuộc công đoạn`;
                continue;
            }
            let participationStartAt = null;
            let participationEndAt = null;
            if (String(machine.process_code || '').trim().toUpperCase() === 'GC' && [line.participation_start_at,line.participation_end_at].some(value=>value!=null)) {
                const start = String(line.participation_start_at || '').trim().replace('T', ' ').replace(/Z$/, '');
                const end = String(line.participation_end_at || '').trim().replace('T', ' ').replace(/Z$/, '');
                const startMs = Date.parse(`${start}Z`);
                const endMs = Date.parse(`${end}Z`);
                if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/.test(start)
                    || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/.test(end)
                    || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || endMs - startMs > 24 * 60 * 60 * 1000) {
                    errors[`machine_lines.${index}.participation_interval`] = 'Gia công: nếu cung cấp thời điểm lịch sử, cần đủ hai mốc hợp lệ (tối đa 24 giờ)';
                    continue;
                }
                participationStartAt = start;
                participationEndAt = end;
            } else if (['CAN','EP'].includes(quantityProcess)) {
                // During staged rollout, absent legacy intervals remain unknown.
                // A supplied interval must be complete and valid; never infer
                // a timestamp from hours or from the production date.
                const supplied = [line.participation_start_at,line.participation_end_at].some(value=>value!=null);
                if (supplied) {
                    const interval = canInterval(line);
                    const normalizedInterval = normalizeCanParticipation(line);
                    const duration = interval ? (interval.end-interval.start)/3600000 : 0;
                    if (!normalizedInterval || !canProductionInterval(line,workDate ?? report?.work_date,report ? report.shift : 'A') ||
                        machineTimeHours>duration+1e-9 || deductionTimeHours>duration+1e-9) {
                        errors[`machine_lines.${index}.participation_interval`] = `${quantityProcess === 'EP' ? 'Ép' : 'Cán'}: khoảng tham gia, ngày/ca hoặc tổng giờ máy và khấu trừ không hợp lệ`;
                        continue;
                    }
                    participationStartAt = normalizedInterval.participation_start_at;
                    participationEndAt = normalizedInterval.participation_end_at;
                }
            }

            // Mài form displays KQSX explicitly and requires KQSX = OK + NG.
            // Enforce the same relationship at the API boundary whenever the
            // updated client sends the field; legacy/edit payloads remain compatible.
            if (String(machine.process_code || "").trim().toUpperCase() === "MAI"
                && line.actual_quantity !== undefined && line.actual_quantity !== null && line.actual_quantity !== "") {
                const actualQuantity = Number(line.actual_quantity);
                if (!Number.isInteger(actualQuantity) || actualQuantity < 0 || actualQuantity !== okQuantity + ngQuantity) {
                    errors[`machine_lines.${index}.actual_quantity`] = `KQSX máy ${index + 1} phải là số nguyên không âm và bằng OK + NG (${okQuantity + ngQuantity})`;
                    continue;
                }
            }

            if (quantityProcess === "CAN" && line.actual_quantity != null && line.actual_quantity !== "") {
                if (!validProcessQuantity(line.actual_quantity, "CAN") || quantityUnits(line.actual_quantity, "CAN") !== quantityUnits(okQuantity, "CAN") + quantityUnits(ngQuantity, "CAN")) {
                    errors[`machine_lines.${index}.actual_quantity`] = "KQSX Cán phải là kg không âm, tối đa hai chữ số thập phân và bằng OK + NG";
                    continue;
                }
            }

            let resolvedStandard;
            try {
                // Only server-loaded, unchanged CAN authority may retain its saved rate.
                // Never trust standard identifiers or rates from the request body.
                const dateKey = value => value instanceof Date ? value.toISOString().slice(0,10) : String(value || '').slice(0,10);
                const stored = quantityProcess === 'CAN' && storedCanReport
                    && dateKey(storedCanReport.work_date) === dateKey(workDate)
                    && Array.isArray(storedCanReport.machine_lines)
                    ? storedCanReport.machine_lines.find(item =>
                        Number(item.machine_id) === Number(machine.id)
                        && normalizeCode(item.product_code).toUpperCase() === productCode.toUpperCase())
                    : null;
                resolvedStandard = stored && Number(stored.standard_output)>0 ? {
                    productCode: stored.product_code, productStandardId: stored.product_standard_id,
                    standardVersionId: stored.standard_version_id, machineStandardId: stored.machine_standard_id,
                    standardOutput: stored.standard_output, standardTimeSeconds: stored.standard_time_seconds,
                    source: stored.standard_source
                } : await standardResolver.resolveStandard({
                    processId,
                    productCode,
                    machineId: machine.id,
                    machineCode: machine.machine_code,
                    workDate
                });
            } catch (error) {
                errors[`machine_lines.${index}.product_code`] = error?.message || `Không resolve được định mức cho ${productCode}`;
                continue;
            }

            const encodedScopeError = validateEncodedGcMachineProduct({
                processCode: machine.process_code,
                productCode,
                machineCode: machine.machine_code,
                isAutomatic: machine.is_automatic,
                operationMode: "MACHINE",
                machineGcWorkType: machine.gc_work_type
            });
            if (encodedScopeError) {
                errors[`machine_lines.${index}.product_code`] = encodedScopeError;
                continue;
            }

            const standardOutput = Number(resolvedStandard.standardOutput);
            if (!Number.isFinite(standardOutput) || standardOutput <= 0) {
                errors[`machine_lines.${index}.product_code`] =
                    `Chưa có định mức hợp lệ cho ${productCode} trên máy ${machine.machine_code}`;
                continue;
            }

            // Định mức là mốc chuẩn cho sản lượng OK. Cho phép sản lượng OK cao hơn
            // định mức nhưng tối đa 200%. NG không bị giới hạn bởi định mức vì số NG
            // chỉ biết chính xác sau khi công nhân khai báo chi tiết lỗi.
            const maximumOutput = standardOutput * machineTimeHours;
            const maximumOkOutput = maximumOutput * 2;
            const outputMetrics = calculateProductionOutput({
                ok: okQuantity,
                defects: normalizedDefects,
                processCode: quantityProcess
            });
            const countedOutput = quantityProcess === 'CAN' ? (quantityUnits(okQuantity,'CAN') + quantityUnits(ngQuantity,'CAN')) / 100 : k2.present ? okQuantity + calculatedNgQuantity : outputMetrics.actualOutput;
            const earnedStandardHours = standardOutput > 0 ? countedOutput / standardOutput : 0;
            if (okQuantity > maximumOkOutput + 0.0001) {
                errors[`machine_lines.${index}.output`] =
                    `Máy ${machine.machine_code}: OK không được vượt 200% định mức (${Math.floor(maximumOkOutput).toLocaleString("vi-VN")} sản phẩm)`;
                continue;
            }

            if (!firstMachine) firstMachine = { machine_code: machine.machine_code, gc_work_type: machine.gc_work_type ?? null, process_code: machine.process_code ?? null };
            let validatedEventId=null;
            if(quantityProcess==='GC' && line.machine_event_id!=null){
                try {
                    validatedEventId=await require('./machineProductionEventService').validateGcSubmissionEvent({
                        query,processId,workDate:workDate??report?.work_date,shift:report?.shift,
                        line:{machine_event_id:line.machine_event_id,machine_id:machine.id,machine_code:machine.machine_code,product_code:resolvedStandard.productCode}
                    });
                } catch(error) {
                    if(!error.isPublic)throw error;
                    errors[`machine_lines.${index}.machine_event_id`]=error.message;
                    continue;
                }
            }
            normalized.push({
                ...(validatedEventId!==null?{machine_event_id:validatedEventId}:{}),
                machine_id: machine.id,
                machine_code: machine.machine_code,
                participation_start_at: participationStartAt,
                participation_end_at: participationEndAt,
                product_standard_id: resolvedStandard.productStandardId,
                standard_version_id: resolvedStandard.standardVersionId,
                machine_standard_id: resolvedStandard.machineStandardId,
                product_code: resolvedStandard.productCode,
                machine_time_hours: machineTimeHours,
                actual_time_hours: actualTimeHours,
                deduction_time_hours: deductionTimeHours,
                deductions: normalizedDeductions,
                standard_time_seconds: Number(resolvedStandard.standardTimeSeconds || 0) || null,
                standard_output: standardOutput,
                standard_source: resolvedStandard.source === "MACHINE" ? "MACHINE" : "PRODUCT_VERSION",
                counted_output: countedOutput,
                earned_standard_hours: earnedStandardHours,
                ok_quantity: okQuantity,
                ng_quantity: ngQuantity,
                maximum_output: maximumOutput,
                defects: normalizedDefects
            });
            totalOk += okQuantity;
            totalNg += ngQuantity;
            totalMaximum += maximumOutput;
        }

        return {
            valid: Object.keys(errors).length === 0,
            lines: normalized,
            firstMachine,
            errors,
            totals: {
                totalOk,
                totalNg,
                totalActual: totalOk + totalNg,
                totalMaximum,
                totalCounted: normalized.reduce((sum, line) => sum + Number(line.counted_output || 0), 0),
                totalEarnedStandardHours: normalized.reduce((sum, line) => sum + Number(line.earned_standard_hours || 0), 0),
                totalMachineHours: normalized.reduce((sum, line) => sum + Number(line.machine_time_hours || 0), 0)
            }
        };
    };
};

const validateMachineLines = createMachineLineValidator();

// CAN interval normalization shared by the validator and capacity callers.
function normalizeCanParticipation(line) {
    const interval=canInterval(line);
    if (!interval) return null;
    const stamp=ms=>new Date(ms).toISOString().replace("T"," ").replace(/Z$/,"");
    return {participation_start_at:stamp(interval.start),participation_end_at:stamp(interval.end)};
}
module.exports = {
    normalizeCanParticipation,
    createMachineLineValidator,
    validateMachineLines
};
