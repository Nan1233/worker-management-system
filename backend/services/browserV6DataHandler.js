'use strict';

function createBrowserV6DataHandler({ query, assertAccess, buildData, codes }) {
  return async function browserV6Data(req, res, next) {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      if (!req.user) return res.status(401).json({success:false,code:'AUTH_REQUIRED'});
      const month = req.body?.yearMonth;
      const id = req.body?.processId;
      if (typeof month !== 'string' || !/^\\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
          !Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({success:false,code:'INVALID_EXPORT_REQUEST'});
      }
      await assertAccess(req.user, id, {action:'REPORT_EXPORT_PROCESS'});
      const rows = await query('SELECT id, process_code FROM processes WHERE id = ?', [id]);
      const code = String(rows[0]?.process_code || '').trim().toUpperCase();
      if (rows.length !== 1 || Number(rows[0].id) !== id || !codes.includes(code)) {
        return res.status(404).json({success:false,code:'EXPORT_PROCESS_NOT_FOUND'});
      }
      const matches = await query('SELECT id FROM processes WHERE UPPER(TRIM(process_code)) = ?', [code]);
      if (matches.length !== 1 || Number(matches[0].id) !== id) {
        return res.status(409).json({success:false,code:'EXPORT_PROCESS_IDENTITY_MISMATCH'});
      }
      const data = await buildData(month, req.user, [code]);
      if (data?.yearMonth !== month || data.dataSource !== 'tidb.production_reports.approved' ||
          data.partialProcessData !== true || data.selectedProcessCodes?.length !== 1 ||
          data.selectedProcessCodes[0] !== code || Object.keys(data.processes || {}).length !== 1 ||
          Number(data.processes[code]?.processId) !== id) {
        return res.status(409).json({success:false,code:'EXPORT_PAYLOAD_SCOPE_MISMATCH'});
      }
      return res.status(200).json({success:true,data});
    } catch (error) { return next(error); }
  };
}
module.exports = { createBrowserV6DataHandler };
