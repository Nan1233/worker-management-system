'use strict';

// Legacy compatibility handler only. Active Excel routes are wired separately
// in reportExportRoutes.js; application bootstrap belongs in server.js.
exports.exportGiaCongExcel = async (req, res) => {
  return res.status(503).json({
    success: false,
    code: 'DESKTOP_EXCEL_REQUIRED',
    message: 'Xuất workbook được thực hiện trên ứng dụng Desktop để bảo vệ RAM máy chủ.'
  });
};
