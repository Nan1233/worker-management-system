const db = require("../config/db");
const { query } = require("./productionTempModelShared");
const { DAILY_HOURS_ENFORCEMENT_ENABLED, DAILY_HOURS_LIMIT, exceedsDailyHoursLimit } = require("../utils/dailyHoursLimit");
const { queryCountedDailyHoursSummary } = require("../utils/dailyCountedHours");
const { incomingDailyWorkHours } = require("../utils/productionDailyHoursCalculation");

const enforceDailyHoursLocked = async (executor, data) => {
    // Feature toggle: preserve the locked daily-hours validation for later re-enabling.
    if (!DAILY_HOURS_ENFORCEMENT_ENABLED) return;
    const workerId = Number(data?.worker_id);
    const workDate = String(data?.work_date || "").slice(0, 10);
    if (!Number.isInteger(workerId) || workerId <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) return;
    // A grouped GC/Mài submission enforces the daily-hours limit on its first child
    // while holding the worker row lock. Later children are in the same transaction:
    // they must not reacquire the same lock or repeat the daily-hours read.
    if (data?._skip_daily_hours_enforcement === true) return;
    await query(executor, `SELECT id FROM workers WHERE id=? FOR UPDATE`, [workerId]);
    // createCompleteReport already read processes.process_code inside this transaction; reuse it.
    const processRows = data?._resolved_process_code !== undefined
        ? [{ process_code: data._resolved_process_code }]
        : await query(executor, `SELECT process_code FROM processes WHERE id=? LIMIT 1`, [Number(data?.process_id)]);
    const processCode = String(processRows?.[0]?.process_code || data?.process_code || data?.extra_data?.process_code || "").trim().toUpperCase();
    const machineLines = Array.isArray(data?._daily_hours_machine_lines) ? data._daily_hours_machine_lines : [];
    const incoming = incomingDailyWorkHours(data, machineLines, processCode);
    const summary = await queryCountedDailyHoursSummary((sql, params) => query(executor, sql, params), { workerId, workDate });
    const existing = summary.knownHours;
    const projected = existing + (incoming ?? 0);
    if (exceedsDailyHoursLimit(projected)) {
        const remaining = Math.max(0, DAILY_HOURS_LIMIT - existing);
        const error = new Error(`Tổng giờ làm được tính trong ngày không được vượt quá 12 giờ. Hiện đã có ${existing.toFixed(2)} giờ, báo cáo này thêm ${incoming===null ? 'chưa xác định' : incoming.toFixed(2)} giờ, chỉ còn ${remaining.toFixed(2)} giờ.`);
        error.status = 422; error.code = "DAILY_WORKING_HOURS_LIMIT_EXCEEDED"; error.isPublic = true;
        error.details = { worker_id: workerId, work_date: workDate, existing_hours: Number(existing.toFixed(4)), incoming_hours: incoming===null ? null : Number(incoming.toFixed(4)), projected_hours: Number(projected.toFixed(4)), limit_hours: DAILY_HOURS_LIMIT, remaining_hours: Number(remaining.toFixed(4)), unknown_groups: summary.unknownGroups, complete: summary.complete && incoming !== null, counted_field: "worker_group_net_or_actual_time", excluded_from_daily_limit: "deduction_time / support hours" };
        throw error;
    }
};

const checkDailyHours = async (connection, { workerId, workDate, incomingActualHours, incomingMachineLines = [], incomingWorkerTotalHours = null, incomingWorkerDeductionHours = null, processCode = '', operationMode = '', isParallelMachineProcess = false, isGc = false, excludeTempReportId = null }) => {
    // Follow the same temporary cross-report daily-hours policy as create().
    if (!DAILY_HOURS_ENFORCEMENT_ENABLED) return null;
    const worker = Number(workerId), date = String(workDate || "").slice(0, 10);
    if (!Number.isInteger(worker) || worker <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const summary = await queryCountedDailyHoursSummary((sql, params) => query(connection, sql, params), { workerId: worker, workDate: date, excludeTempReportId });
    const incoming = incomingDailyWorkHours(
        { actual_time: incomingActualHours, operation_mode:operationMode, worker_total_hours:incomingWorkerTotalHours, worker_deduction_hours:incomingWorkerDeductionHours },
        Array.isArray(incomingMachineLines) ? incomingMachineLines : [],
        processCode || (isGc ? "GC" : isParallelMachineProcess ? "MAI" : "")
    );
    const existingHours = summary.knownHours;
    const projectedHours = existingHours + (incoming ?? 0);
    if (exceedsDailyHoursLimit(projectedHours)) {
        const remainingHours = Math.max(0, DAILY_HOURS_LIMIT - existingHours);
        const error = new Error(`Tổng giờ làm được tính trong ngày không được vượt quá 12 giờ. Hiện đã có ${existingHours.toFixed(2)} giờ, báo cáo này thêm ${incoming===null ? 'chưa xác định' : incoming.toFixed(2)} giờ, chỉ còn ${remainingHours.toFixed(2)} giờ.`);
        error.status = 422; error.code = "DAILY_WORKING_HOURS_LIMIT_EXCEEDED"; error.isPublic = true;
        error.details = { worker_id: worker, work_date: date, existing_hours: Number(existingHours.toFixed(4)), incoming_hours: incoming===null ? null : Number(incoming.toFixed(4)), projected_hours: Number(projectedHours.toFixed(4)), limit_hours: DAILY_HOURS_LIMIT, remaining_hours: Number(remainingHours.toFixed(4)), unknown_groups: summary.unknownGroups, complete: summary.complete && incoming !== null, counted_field: "worker_group_net_or_actual_time", excluded_from_daily_limit: "deduction_time / support hours" };
        throw error;
    }
    return { existingHours, incomingTotalHours: incoming, projectedHours: summary.complete && incoming !== null ? projectedHours : null, knownProjectedHours: projectedHours, unknownGroups: summary.unknownGroups, complete: summary.complete && incoming !== null, limitHours: DAILY_HOURS_LIMIT };
};

const enforceDailyWorkerHours = async (data, executor = db, machineLines = []) => {
    // Feature toggle: preserve the daily-hours validation code for later re-enabling.
    if (!DAILY_HOURS_ENFORCEMENT_ENABLED) return null;
    const workerId = Number(data?.worker_id);
    const workDate = String(data?.work_date || "").slice(0, 10);
    if (!Number.isInteger(workerId) || workerId <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) return null;
    const processRows = await query(executor, `SELECT process_code FROM processes WHERE id=? LIMIT 1`, [Number(data?.process_id)]);
    const resolvedProcessCode = String(processRows?.[0]?.process_code || "").trim().toUpperCase();
    // Keep the DB-resolved process code for the later persistence transaction. This
    // avoids repeating the same master-data lookup and lets the locked daily-hours
    // check reuse the authoritative value rather than issuing another SELECT.
    if (resolvedProcessCode) {
        data.process_code = resolvedProcessCode;
        data._resolved_process_code = resolvedProcessCode;
    }
    const resolvedCode = resolvedProcessCode || String(data?.process_code || data?.extra_data?.process_code || "").trim().toUpperCase();
    const incoming = incomingDailyWorkHours(data, machineLines, resolvedCode);
    const summary = await queryCountedDailyHoursSummary((sql, params) => query(executor, sql, params), { workerId, workDate });
    const existing = summary.knownHours;
    const projected = existing + (incoming ?? 0);
    if (exceedsDailyHoursLimit(projected)) {
        const error = new Error(`Tổng giờ làm trong ngày không được vượt quá 12 giờ. Hiện đã có ${existing.toFixed(2)} giờ, báo cáo này thêm ${incoming===null ? 'chưa xác định' : incoming.toFixed(2)} giờ.`);
        error.status = 422; error.code = "DAILY_WORKING_HOURS_LIMIT_EXCEEDED"; error.isPublic = true;
        error.details = { worker_id: workerId, work_date: workDate, existing_hours: Number(existing.toFixed(4)), incoming_hours: incoming===null ? null : Number(incoming.toFixed(4)), projected_hours: Number(projected.toFixed(4)), limit_hours: DAILY_HOURS_LIMIT, unknown_groups: summary.unknownGroups, complete: summary.complete && incoming !== null, counted_field: "worker_group_net_or_actual_time" };
        throw error;
    }
    return { existingHours: existing, incomingActualHours: incoming, projectedHours: summary.complete && incoming !== null ? projected : null, knownProjectedHours: projected, unknownGroups: summary.unknownGroups, complete: summary.complete && incoming !== null, limitHours: DAILY_HOURS_LIMIT };
};

module.exports = { enforceDailyHoursLocked, checkDailyHours, enforceDailyWorkerHours };
