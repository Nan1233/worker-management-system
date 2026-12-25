const db = require("../config/db");
const { query } = require("./productionTempModelShared");
const { quantityUnits } = require("../../shared/productionMetricPrimitives.cjs");

module.exports = {
    async createDefectsBatch(groups = [], executor = db) {
        const values = [];
        for (const group of (Array.isArray(groups) ? groups : [])) {
            const reportId = Number(group?.tempReportId);
            if (!Number.isInteger(reportId) || reportId <= 0) continue;
            for (const item of (Array.isArray(group?.items) ? group.items : [])) {
                const quantity = Number(group?.processId) === 8
                    ? quantityUnits(item?.quantity, "CAN") / 100
                    : Math.trunc(Number(item?.quantity) || 0);
                const typeId = Number(item?.defect_type_id) || 0;
                if (typeId > 0 && quantity > 0) values.push([reportId, typeId, quantity]);
            }
        }
        if (!values.length) return;
        await query(executor, `INSERT INTO production_temp_defects (temp_report_id, defect_type_id, quantity) VALUES ${values.map(() => "(?, ?, ?)").join(", ")}`, values.flat());
    },

    async createDeductionsBatch(groups = [], executor = db) {
        const values = [];
        for (const group of (Array.isArray(groups) ? groups : [])) {
            const reportId = Number(group?.tempReportId);
            if (!Number.isInteger(reportId) || reportId <= 0) continue;
            for (const item of (Array.isArray(group?.items) ? group.items : [])) {
                const hours = Number(item?.hours) || 0;
                const typeId = Number(item?.deduction_type_id) || 0;
                if (typeId > 0 && hours > 0) values.push([reportId, typeId, hours]);
            }
        }
        if (!values.length) return;
        await query(executor, `INSERT INTO production_temp_deductions (temp_report_id, deduction_type_id, hours) VALUES ${values.map(() => "(?, ?, ?)").join(", ")}`, values.flat());
    },

    async createDefects(tempReportId, processId, defects, executor = db) {
        if (!Array.isArray(defects) || defects.length === 0) return;

        const validItems = defects
            .map((item) => ({
                defectTypeId: Number(item.defect_type_id) || null,
                defectName: String(item.defect_name || "").trim(),
                quantity: Number(processId) === 8 ? quantityUnits(item.quantity, "CAN") : Number(item.quantity) || 0
            }))
            .filter((item) => item.quantity > 0);

        if (!validItems.length) return;

        const unresolvedNames = [
            ...new Set(
                validItems
                    .filter((item) => !item.defectTypeId && item.defectName)
                    .map((item) => item.defectName)
            )
        ];

        const nameToId = new Map();
        if (unresolvedNames.length) {
            const placeholders = unresolvedNames.map(() => "?").join(",");
            const rows = await query(
                executor,
                `SELECT id, defect_name
                 FROM defect_types
                 WHERE process_id = ?
                   AND status = 'active'
                   AND defect_name IN (${placeholders})`,
                [processId, ...unresolvedNames]
            );
            rows.forEach((row) => nameToId.set(String(row.defect_name), Number(row.id)));
        }

        const defectTotals = new Map();
        for (const item of validItems) {
            const defectTypeId = item.defectTypeId || nameToId.get(item.defectName) || null;
            if (!defectTypeId) continue;
            defectTotals.set(defectTypeId, (defectTotals.get(defectTypeId) || 0) + item.quantity);
        }
        const values = [...defectTotals.entries()]
            .filter(([, quantity]) => quantity > 0)
            .map(([defectTypeId, quantity]) => [tempReportId, defectTypeId, Number(processId) === 8 ? quantity / 100 : Math.trunc(quantity)]);

        if (!values.length) return;

        const placeholders = values.map(() => "(?, ?, ?)").join(",");
        await query(
            executor,
            `INSERT INTO production_temp_defects
             (temp_report_id, defect_type_id, quantity)
             VALUES ${placeholders}`,
            values.flat()
        );
    },

    async createDeductions(tempReportId, processId, deductions, executor = db) {
        if (!Array.isArray(deductions) || deductions.length === 0) return;

        const validItems = deductions
            .map((item) => ({
                deductionTypeId: Number(item.deduction_type_id) || null,
                deductionName: String(item.deduction_name || "").trim(),
                hours: Number(item.hours) || 0
            }))
            .filter((item) => item.hours > 0);

        if (!validItems.length) return;

        const unresolvedNames = [
            ...new Set(
                validItems
                    .filter((item) => !item.deductionTypeId && item.deductionName)
                    .map((item) => item.deductionName)
            )
        ];

        const nameToId = new Map();
        if (unresolvedNames.length) {
            const placeholders = unresolvedNames.map(() => "?").join(",");
            const rows = await query(
                executor,
                `SELECT id, deduction_name
                 FROM deduction_types
                 WHERE process_id = ?
                   AND status = 'active'
                   AND deduction_name IN (${placeholders})`,
                [processId, ...unresolvedNames]
            );
            rows.forEach((row) => nameToId.set(String(row.deduction_name), Number(row.id)));
        }

        const deductionTotals = new Map();
        for (const item of validItems) {
            const deductionTypeId = item.deductionTypeId || nameToId.get(item.deductionName) || null;
            if (!deductionTypeId) continue;
            deductionTotals.set(deductionTypeId, (deductionTotals.get(deductionTypeId) || 0) + item.hours);
        }
        const values = [...deductionTotals.entries()]
            .filter(([, hours]) => hours > 0)
            .map(([deductionTypeId, hours]) => [tempReportId, deductionTypeId, hours]);

        if (!values.length) return;

        const placeholders = values.map(() => "(?, ?, ?)").join(",");
        await query(
            executor,
            `INSERT INTO production_temp_deductions
             (temp_report_id, deduction_type_id, hours)
             VALUES ${placeholders}`,
            values.flat()
        );
    },

};
