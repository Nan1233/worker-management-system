const { getDeductionsByProcess } = require("../services/deductionCatalogueService");

exports.getDeductionsByProcess = async (req, res) => {
  try {
    const processId = Number(req.params.id);
    if (!Number.isInteger(processId) || processId <= 0) {
      return res.status(400).json({ success: false, message: "process_id không hợp lệ" });
    }

    const data = await getDeductionsByProcess(processId);

    // Diagnostic only: lets the live deployment be verified from the browser
    // Network tab (Response Headers) without reading the payload.
    res.set("X-KTC-Deduction-Count", String(Array.isArray(data) ? data.length : 0));
    res.set("X-KTC-Deduction-Catalogue", "process-active-v2");
    return res.json({ success: true, data });
  } catch (error) {
    console.error("GET DEDUCTIONS ERROR:", error);
    return res.status(500).json({ success: false, message: "Không thể xử lý loại trừ giờ" });
  }
};
