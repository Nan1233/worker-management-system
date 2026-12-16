"use strict";

const { buildLogicalDuplicateKey } = require("./logicalDuplicateReportService");
const { observationsForLines } = require("../domain/gcKqdObservations");
const {gcGroupMetadata}=require('./gcSubmissionAccounting');

// Pure helpers for grouping machine/product lines into child production reports.
// Keep these rules independent of transactions and DB access.
const processCodeOf = (data) => String(data?._resolved_process_code || data?.process_code || data?.extra_data?.process_code || "").trim().toUpperCase();
const isGiaCongProcess = (data) => processCodeOf(data) === "GC";
const isMaiProcess = (data) => ["MAI", "DO", "CAN", "EP"].includes(processCodeOf(data));
const shouldSplitMachineReports = (data, machineLines) =>
    Array.isArray(machineLines) && machineLines.length > 1 && (isGiaCongProcess(data) || isMaiProcess(data));

const sumLineNumber = (lines, field) => lines.reduce((sum, line) => sum + (Number(line?.[field]) || 0), 0);
const netHours = line => Math.max(0, (Number(line.machine_time_hours)||0)-(Number(line.deduction_time_hours)||0));
const weightedHourlyRate = lines => {
    const hours=lines.reduce((n,line)=>n+netHours(line),0);
    return hours>0 ? lines.reduce((n,line)=>n+netHours(line)*(Number(line.standard_output)||0),0)/hours : Number(lines[0]?.standard_output)||0;
};

// Mài: duplicate entries for the exact same physical machine + product are
// one production report. Keep the source lines so splitMachineLinePayload can
// preserve and batch all their NG/deduction details without losing quantities.
const groupMaiMachineProductLines = (machineLines) => {
    const groups = new Map();
    const additiveFields = [
        "machine_time_hours", "actual_time_hours", "deduction_time_hours",
        "counted_output", "maximum_output", "earned_standard_hours",
        "ok_quantity", "ng_quantity"
    ];
    for (const line of Array.isArray(machineLines) ? machineLines : []) {
        const machine = String(line?.machine_code || "").trim().toUpperCase();
        const product = String(line?.product_code || "").trim().toUpperCase();
        // Do not silently combine incomplete rows; normal validation handles them.
        if (!machine || !product) {
            const uniqueKey = `__UNMATCHED__:${groups.size}`;
            groups.set(uniqueKey, { ...line, _source_machine_lines: [line] });
            continue;
        }
        const key = `${machine}::${product}::${line.standard_version_id ?? ""}::${line.machine_standard_id ?? ""}::${line.standard_output ?? ""}`;
        const existing = groups.get(key);
        if (!existing) {
            const grouped = { ...line, _source_machine_lines: [line] };
            for (const field of additiveFields) grouped[field] = Number(line?.[field]) || 0;
            groups.set(key, grouped);
            continue;
        }
        existing._source_machine_lines.push(line);
        for (const field of additiveFields) {
            existing[field] = (Number(existing[field]) || 0) + (Number(line?.[field]) || 0);
        }
        existing.defects = [
            ...(Array.isArray(existing.defects) ? existing.defects : []),
            ...(Array.isArray(line?.defects) ? line.defects : [])
        ];
        existing.deductions = [
            ...(Array.isArray(existing.deductions) ? existing.deductions : []),
            ...(Array.isArray(line?.deductions) ? line.deductions : [])
        ];
    }
    return [...groups.values()].map(group => ({...group, standard_output: weightedHourlyRate(group._source_machine_lines)}));
};
// Stable child request IDs are keyed by physical machine, not product line.
const childRequestId = (groupRequestId, lines, index) => {
    const line = Array.isArray(lines) ? (lines[0] || {}) : (lines || {});
    // A report belongs to a product line, not to a physical machine. Include
    // product identity and position so two products on the same machine never collide.
    const identity = [
        String(line.machine_code || "").trim().toUpperCase(),
        String(line.product_code || "").trim().toUpperCase(),
        String(index)
    ].join("|");
    // Preserve existing IDs for short keys; bind the full key for long ones.
    const fullKey = String(groupRequestId);
    const digest = require("node:crypto").createHash("sha256").update(fullKey.length > 80 ? JSON.stringify([fullKey, identity]) : identity).digest("hex").slice(0, 20);
    return `${String(groupRequestId).slice(0, 80)}:line:${digest}`;
};

const splitMachineLinePayload = (data, lineOrLines, requestId, index, totalCount = 1) => {
    const lines = Array.isArray(lineOrLines) ? lineOrLines : [lineOrLines];
    const line = lines[0] || {};
    const defects = lines.flatMap((item) => Array.isArray(item?.defects) ? item.defects : []);
    const deductions = lines.flatMap((item) => Array.isArray(item?.deductions) ? item.deductions : []);
    const extra = typeof data.extra_data === "string" ? (() => { try { return JSON.parse(data.extra_data); } catch { return {}; } })() : (data.extra_data || {});
    const groupMetadata = isGiaCongProcess(data)
        ? gcGroupMetadata(requestId,totalCount,index)
        : { machine_group_request_id: requestId, machine_group_machine_count: totalCount, machine_group_machine_index: index, machine_split_report: true };
    const productCodes = [...new Set(lines.map((item) => String(item?.product_code || "").trim()).filter(Boolean))];
    // Independent worker totals live only in the group record. Retain legacy
    // machine-derived fields until their existing consumers are migrated.
    const {worker_total_hours,worker_deduction_hours,...legacyData}=data;
    return {
        ...(isGiaCongProcess(data)?legacyData:data),
        machine_no: line.machine_code || data.machine_no || null,
        product_name: productCodes.join(", ") || data.product_name || null,
        total_time: sumLineNumber(lines, "machine_time_hours"),
        // GC alone uses the zero-parent-time physical-event convention.
        // MAI/DO/CAN/EP child reports carry their own net working time.
        actual_time: isGiaCongProcess(data) ? 0 : sumLineNumber(lines, "machine_time_hours") - sumLineNumber(lines, "deduction_time_hours"),
        deduction_time: sumLineNumber(lines, "deduction_time_hours"),
        standard_output: isGiaCongProcess(data) ? sumLineNumber(lines, "standard_output") : weightedHourlyRate(lines),
        standard_version_id: lines.every((item) => String(item?.standard_version_id || "") === String(line?.standard_version_id || "")) ? (line.standard_version_id || null) : null,
        machine_standard_id: lines.every((item) => String(item?.machine_standard_id || "") === String(line?.machine_standard_id || "")) ? (line.machine_standard_id || null) : null,
        actual_output: sumLineNumber(lines, "counted_output"),
        tt_ok: sumLineNumber(lines, "ok_quantity"),
        tt_ng: sumLineNumber(lines, "ng_quantity"),
        defects,
        deductions,
        client_request_id: childRequestId(requestId, lines, index),
        // Preserve separate MAI runs even when machine, product and shift repeat.
        // The submission-level duplicate key and client_request_id still protect
        // retries of the same full request; index identifies each child within it.
        logical_duplicate_key: (() => {
            const canonicalKey = buildLogicalDuplicateKey({
                workerId: data.worker_id, processId: data.process_id, workDate: data.work_date,
                shift: data.shift, operationMode: data.operation_mode ?? data.operationMode,
                machineNo: line.machine_code || data.machine_no,
                productName: productCodes.join(", ") || data.product_name,
                machineLines: lines
            });
            return processCodeOf(data) === "MAI"
                ? require("node:crypto").createHash("sha256")
                    .update(`mai-run:${canonicalKey}:${index}`).digest("hex")
                : canonicalKey;
        })(),
        extra_data: { ...observationsForLines(extra, lines), ...groupMetadata }
    };
};


module.exports = {
    isGiaCongProcess,
    isMaiProcess,
    shouldSplitMachineReports,
    groupMaiMachineProductLines,
    childRequestId,
    splitMachineLinePayload,
};
