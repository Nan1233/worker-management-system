const service = require('../services/excelMasterSyncService');

function sendError(res, error) {
  console.error('EXCEL_MASTER_SYNC_ERROR', error);
  return res.status(error.statusCode || 500).json({
    success: false,
    code: error.code || 'EXCEL_MASTER_SYNC_FAILED',
    message: error.message || 'Đồng bộ Excel thất bại',
    details: error.details || undefined
  });
}

function handleSyncRequest(loadData) {
  return async (req, res) => {
    try {
      const data = await loadData(req);
      res.json({ success: true, data });
    } catch (error) { sendError(res, error); }
  };
}

exports.preview = handleSyncRequest((req) => service.preview(req.body || {}, req.user));
exports.apply = handleSyncRequest((req) => service.apply(req.body || {}, req.user));
exports.listBatches = handleSyncRequest((req) => service.listBatches(req.query.limit, req.user));
exports.getBatchLogs = handleSyncRequest((req) => service.getBatchLogs(Number(req.params.id), req.user, req.query.page !== undefined || req.query.page_size !== undefined ? { page: req.query.page, pageSize: req.query.page_size } : null));
