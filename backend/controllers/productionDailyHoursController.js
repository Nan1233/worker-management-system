const { queryCountedDailyHours } = require("../utils/dailyCountedHours");
const db = require("../config/db");

exports.getDailyHours = async (req, res) => {
    try {
        const workerId = Number(req.user?.worker_id);
        const workDate = String(req.query?.date || "").trim();
        if (!Number.isInteger(workerId) || workerId <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) return res.status(400).json({ success: false, message: "Ngày làm việc không hợp lệ" });
        const excludeRaw = req.query?.exclude_report_id;
        const excludeTempReportId = excludeRaw === undefined || excludeRaw === "" ? null : Number(excludeRaw);
        if (excludeTempReportId !== null && (!Number.isInteger(excludeTempReportId) || excludeTempReportId <= 0)) return res.status(400).json({ success: false, message: "Mã báo cáo đang sửa không hợp lệ" });
        // Same query as every 12-hour write guard (utils/dailyCountedHours.js): GC machine reports count
        // MAX(machine - deduction) of their lines and split GC groups count once. The worker filter means
        // excluding a report id can only drop this worker's own report being edited.
        const countedHours = await queryCountedDailyHours((sql, params) => db.promise().query(sql, params).then(([rows]) => rows), { workerId, workDate, excludeTempReportId });
        return res.json({ success: true, data: { work_date: workDate, counted_hours: Number(countedHours.toFixed(4)), limit_hours: 12 } });
    } catch (error) { console.error("GET DAILY WORKING HOURS ERROR:", error); return res.status(error.status || 500).json({ success: false, message: error.message || "Không thể lấy tổng giờ làm hôm nay" }); }
};
