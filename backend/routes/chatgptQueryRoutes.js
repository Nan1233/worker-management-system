'use strict';

const express = require('express');
const authMiddleware = require('../middleware/authMiddleware');
const { validateKtcQueryRequest } = require('../services/chatgptQueryContract');
const { authorizeKtcChatgptQuery } = require('../services/chatgptQueryExecutionAuthorization');
const { executeProductionAggregateQuery } = require('../services/chatgptProductionAggregateQueries');
const { executeProductionReportListQuery } = require('../services/chatgptProductionReportListQueries');

const router = express.Router();

router.post('/query', authMiddleware, async (req, res, next) => {
  const startedAt = Date.now();
  let queryId = 'invalid';
  const databaseSource = String(process.env.KTC_DATABASE_SOURCE || 'unconfigured').toLowerCase();
  try {
    const request = validateKtcQueryRequest(req.body);
    queryId = request.queryId;
    const authorization = await authorizeKtcChatgptQuery({
      queryId,
      actor: req.user,
      filters: request.filters
    });

    let result;
    if ([
      'reports.summary',
      'reports.by_day',
      'reports.by_process',
      'reports.by_shift',
      'reports.top_products'
    ].includes(queryId)) {
      result = await executeProductionAggregateQuery({
        queryId,
        filters: request.filters,
        scope: authorization.scope
      });
    } else if (['reports.approved.list', 'reports.pending.list'].includes(queryId)) {
      result = await executeProductionReportListQuery({
        queryId,
        actor: req.user,
        filters: request.filters
      });
    } else {
      const error = new Error('Truy vấn này chưa được triển khai');
      error.code = 'QUERY_NOT_IMPLEMENTED';
      error.status = 501;
      throw error;
    }

    // Audit metadata only: never log query filters, SQL, tokens, or returned rows.
    console.info(JSON.stringify({
      type: 'chatgpt_query',
      requestId: req.requestId || null,
      actorId: Number(req.user.id),
      role: String(req.user.role || ''),
      queryId,
      databaseSource,
      durationMs: Date.now() - startedAt,
      rowCount: Array.isArray(result?.data) ? result.data.length : 1,
      outcome: 'success'
    }));
    return res.status(200).json({ success: true, request_id: req.requestId || null, database_source: databaseSource, data: result });
  } catch (error) {
    console.warn(JSON.stringify({
      type: 'chatgpt_query',
      requestId: req.requestId || null,
      actorId: Number(req.user?.id) || null,
      queryId,
      durationMs: Date.now() - startedAt,
      outcome: 'error',
      code: String(error?.code || 'INTERNAL_ERROR')
    }));
    return next(error);
  }
});

module.exports = router;
