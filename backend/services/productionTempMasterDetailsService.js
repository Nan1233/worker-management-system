const { query } = require("../models/productionTempModelShared");

// One catalogue lookup per type per request, preserving each report's own quantities.
const resolveMasterDetailsBatch = async (processId, groups, executor) => {
    const inputs = groups.map(group => ({
        defects: Array.isArray(group.defects) ? group.defects : [],
        deductions: Array.isArray(group.deductions) ? group.deductions : []
    }));
    await require("./customReportCategoryService").ensureCustomReportCategories({
        processId, defects: inputs.flatMap(group => group.defects),
        deductions: inputs.flatMap(group => group.deductions),
        query: (sql, params) => query(executor, sql, params)
    });
    const normalizeDefects = (defects) => defects.map((item) => ({
        id: Number(item?.defect_type_id || item?.id || 0) || null,
        code: String(item?.defect_code || item?.defect_type_code || item?.code || "").trim(),
        name: String(item?.defect_name || item?.name || item?.label || "").trim(),
        quantity: Number(processId) === 8 ? Number(item?.quantity ?? item?.qty ?? item?.ng_quantity ?? 0) : Math.trunc(Number(item?.quantity ?? item?.qty ?? item?.ng_quantity ?? 0) || 0)
    })).filter((x) => x.quantity > 0);

    const normalizeDeductions = (deductions) => deductions.map((item) => ({
        id: Number(item?.deduction_type_id || item?.id || 0) || null,
        code: String(item?.deduction_code || item?.code || "").trim(),
        name: String(item?.deduction_name || item?.name || item?.label || "").trim(),
        hours: Number(item?.hours ?? item?.deduction_hours ?? 0) || 0
    })).filter((x) => x.hours > 0);

    const resolve = async (table, items, label) => {
        if (!items.length) return [];
        const ids = [...new Set(items.map((x) => x.id).filter(Boolean))];
        const codes = [...new Set(items.map((x) => x.code).filter(Boolean))];
        const names = [...new Set(items.map((x) => x.name).filter(Boolean))];
        const missingIdentity = items.find(item => !item.id && !item.code && !item.name);
        if (missingIdentity) {
            const error = new Error(`Không xác định được ${label}: thiếu mã hoặc tên`);
            error.status = 422;
            error.code = label === "loại lỗi NG" ? "DEFECT_TYPE_NOT_FOUND" : "DEDUCTION_TYPE_NOT_FOUND";
            error.isPublic = true;
            error.details = { process_id: processId, item: missingIdentity };
            throw error;
        }
        const clauses = [];
        const params = [Number(processId)];
        if (ids.length) { clauses.push(`id IN (${ids.map(() => "?").join(",")})`); params.push(...ids); }
        if (codes.length) { clauses.push(`${table === "defect_types" ? "defect_code" : "deduction_code"} IN (${codes.map(() => "?").join(",")})`); params.push(...codes); }
        if (names.length) { clauses.push(`${table === "defect_types" ? "defect_name" : "deduction_name"} IN (${names.map(() => "?").join(",")})`); params.push(...names); }
        const rows = await query(executor,
            `SELECT id, ${table === "defect_types" ? "defect_code, defect_name" : "deduction_code, deduction_name"}
             FROM ${table} WHERE process_id=? AND status='active' AND (${clauses.join(" OR ")})`, params);
        const byId = new Map(rows.map((r) => [Number(r.id), r]));
        const codeField = table === "defect_types" ? "defect_code" : "deduction_code";
        const nameField = table === "defect_types" ? "defect_name" : "deduction_name";
        const byCode = new Map(rows.map((r) => [String(r[codeField] || "").trim().toUpperCase(), r]));
        const byName = new Map(rows.map((r) => [String(r[nameField] || "").trim(), r]));
        return items.map((item) => {
            const master = (item.id && byId.get(item.id)) || (item.code && byCode.get(item.code.toUpperCase())) || (item.name && byName.get(item.name));
            if (!master) {
                const error = new Error(`Không xác định được ${label}: ${item.code || item.name || item.id}`);
                error.status = 422; error.code = label === "loại lỗi NG" ? "DEFECT_TYPE_NOT_FOUND" : "DEDUCTION_TYPE_NOT_FOUND";
                error.isPublic = true; error.details = { process_id: processId, item }; throw error;
            }
            if (table === "defect_types") return { defect_type_id: Number(master.id), defect_code: master.defect_code || "", defect_name: master.defect_name || "", quantity: item.quantity };
            return { deduction_type_id: Number(master.id), deduction_code: master.deduction_code || "", deduction_name: master.deduction_name || "", hours: item.hours };
        });
    };

    const normalized = inputs.map(group => ({
        defects: normalizeDefects(group.defects), deductions: normalizeDeductions(group.deductions)
    }));
    const allDefects = await resolve("defect_types", normalized.flatMap(group => group.defects), "loại lỗi NG");
    const allDeductions = await resolve("deduction_types", normalized.flatMap(group => group.deductions), "loại trừ giờ");
    let defectOffset = 0, deductionOffset = 0;
    return normalized.map(group => {
    const resolvedDefects = allDefects.slice(defectOffset, defectOffset + group.defects.length);
    const resolvedDeductions = allDeductions.slice(deductionOffset, deductionOffset + group.deductions.length);
    defectOffset += group.defects.length;
    deductionOffset += group.deductions.length;
    const defectTotals = new Map();
    for (const item of resolvedDefects) {
        const id = item.defect_type_id;
        const existing = defectTotals.get(id);
        if (existing) existing.quantity = Number(processId) === 8 ? (Math.round(existing.quantity * 100) + Math.round(item.quantity * 100)) / 100 : existing.quantity + item.quantity;
        else defectTotals.set(id, { ...item });
    }
    const deductionTotals = new Map();
    for (const item of resolvedDeductions) {
        const id = item.deduction_type_id;
        const existing = deductionTotals.get(id);
        if (existing) existing.hours += item.hours;
        else deductionTotals.set(id, { ...item });
    }
    return {
        defects: [...defectTotals.values()],
        deductions: [...deductionTotals.values()]
    };
    });
};

const resolveMasterDetails = async (processId, defects, deductions, executor) =>
    (await resolveMasterDetailsBatch(processId, [{ defects, deductions }], executor))[0];

module.exports = { resolveMasterDetails, resolveMasterDetailsBatch };
