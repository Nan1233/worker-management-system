const { queryCountedDailyHours } = require("../utils/dailyCountedHours");
const db = require("../config/db");

async function getDailyHours({ workerId, workDate, excludeTempReportId }) {
    // Same query as every 12-hour write guard (utils/dailyCountedHours.js): GC machine reports count
    // MAX(machine - deduction) of their lines and split GC groups count once. The worker filter means
    // excluding a report id can only drop this worker's own report being edited.
    const countedHours = await queryCountedDailyHours((sql, params) => db.promise().query(sql, params).then(([rows]) => rows), { workerId, workDate, excludeTempReportId });
    return { work_date: workDate, counted_hours: Number(countedHours.toFixed(4)), limit_hours: 12 };
}

module.exports = { getDailyHours };
