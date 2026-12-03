const { getDefectsByProcess } = require("../services/defectCatalogueService");

exports.getDefectsByProcess = async (req, res) => {
  try {
    const processId = Number(req.params.id);
    if (!Number.isInteger(processId) || processId <= 0) {
      return res.status(400).json({ success: false, message: "process_id không hợp lệ" });
    }

    const data = await getDefectsByProcess(processId);

    return res.json({ success: true, data });
  } catch (error) {
    console.error("GET DEFECTS ERROR:", error);
    return res.status(500).json({ success: false, message: "Không thể xử lý loại lỗi" });
  }
};
