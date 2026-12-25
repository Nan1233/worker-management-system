const { queryCountedDailyHoursSummary } = require("../utils/dailyCountedHours");
const db = require("../config/db");

async function getDailyHours({ workerId, workDate, excludeTempReportId }) {
    const summary = await queryCountedDailyHoursSummary((sql, params) => db.promise().query(sql, params).then(([rows]) => rows), { workerId, workDate, excludeTempReportId });
    // Keep counted_hours backward-compatible as the known subtotal; explicitly flag incomplete history.
    return { work_date: workDate, counted_hours: Number(summary.knownHours.toFixed(4)), unknown_groups: summary.unknownGroups, complete: summary.complete, limit_hours: 12 };
}

module.exports = { getDailyHours };
