const { getDailyHours } = require("../services/productionDailyHoursReadService");

exports.getDailyHours = async (req, res) => {
    try {
        const workerId = Number(req.user?.worker_id);
        const workDate = String(req.query?.date || "").trim();
        if (!Number.isInteger(workerId) || workerId <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) return res.status(400).json({ success: false, message: "Ngày làm việc không hợp lệ" });
        const excludeRaw = req.query?.exclude_report_id;
        const excludeTempReportId = excludeRaw === undefined || excludeRaw === "" ? null : Number(excludeRaw);
        if (excludeTempReportId !== null && (!Number.isInteger(excludeTempReportId) || excludeTempReportId <= 0)) return res.status(400).json({ success: false, message: "Mã báo cáo đang sửa không hợp lệ" });
        const data = await getDailyHours({ workerId, workDate, excludeTempReportId });
        return res.json({ success: true, data: data });
    } catch (error) { console.error("GET DAILY WORKING HOURS ERROR:", error); return res.status(error.status || 500).json({ success: false, message: error.message || "Không thể lấy tổng giờ làm hôm nay" }); }
};
