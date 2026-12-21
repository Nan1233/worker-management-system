'use strict';
const { resolveTarget, sign, newNonce } = require('../services/excelProxyIsolationContract');

function createProxyHandler(path) {
  return async (req, res, next) => {
    try {
      const base = resolveTarget(process.env); // Must validate before forwarding credentials.
      const body = JSON.stringify(req.body || {});
      const timestamp = String(Date.now());
      const nonce = newNonce();
      const headers = {
        Authorization: req.get('Authorization') || '',
        'Content-Type': 'application/json',
        Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/json',
        'X-KTC-Excel-Timestamp': timestamp,
        'X-KTC-Excel-Nonce': nonce,
        'X-KTC-Excel-Signature': sign('POST', path, body, timestamp, nonce, process.env),
      };
      const response = await fetch(base + path, {
        method: 'POST', headers, body, redirect: 'manual',
        signal: AbortSignal.timeout(30000),
      });
      if (response.status >= 300 && response.status < 400) {
        return res.status(502).json({ success: false, code: 'EXCEL_PROXY_REDIRECT_FORBIDDEN' });
      }
      const contentType = response.headers.get('content-type');
      if (contentType) res.setHeader('Content-Type', contentType);
      for (const header of ['content-disposition', 'cache-control', 'etag']) {
        const value = response.headers.get(header);
        if (value) res.setHeader(header, value);
      }
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(response.status).send(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      if (error.code === 'EXCEL_TARGET_NOT_CONFIGURED' || error.code === 'EXCEL_TARGET_ENV_MISMATCH') {
        return res.status(503).json({ success: false, code: error.code });
      }
      if (error.name === 'TimeoutError' || error.name === 'AbortError') {
        return res.status(504).json({ success: false, code: 'EXCEL_PROXY_TIMEOUT' });
      }
      return res.status(502).json({ success: false, code: 'EXCEL_PROXY_UPSTREAM_FAILED' });
    }
  };
}

exports.exportGiaCongExcel = createProxyHandler('/reports/export-excel/render-proxy');
exports.exportProcess = createProxyHandler('/reports/export-excel/process/render-proxy');
