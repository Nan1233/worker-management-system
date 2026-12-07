'use strict';

const db = require('../config/db');
const { scopeSql } = require('./processAuthorizationService');

const BASE_WHERE = [
  "LOWER(TRIM(COALESCE(pr.status,'')))='approved'",
  'pr.work_date >= ?',
  'pr.work_date <= ?',
  // A split parent is a container, not an additional production report.
  "NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id'))=CAST(pr.id AS CHAR))",
];

const GROUPS = Object.freeze({
  'reports.by_day': { select: 'pr.work_date AS work_date', group: 'pr.work_date', order: 'pr.work_date ASC' },
  'reports.by_process': { select: 'p.id AS process_id, p.process_code, p.process_name', group: 'p.id, p.process_code, p.process_name', order: 'p.process_name ASC, p.id ASC' },
  'reports.by_shift': { select: 'pr.shift AS shift', group: 'pr.shift', order: 'pr.shift ASC' },
});

function buildWhere(filters, scope) {
  const where = [...BASE_WHERE];
  const params = [filters.from, filters.to];
  if (filters.process_id !== undefined) {
    where.push('pr.process_id=?');
    params.push(filters.process_id);
  }
  const scoped = scopeSql(scope, 'pr.process_id');
  if (scoped.clause) {
    where.push(scoped.clause.replace(/^\\s*AND\\s+/i, ''));
    params.push(...scoped.params.slice(params.length));
  }
  return { sql: where.join(' AND '), params };
}

/**
 * Execute only the four reviewed aggregate query shapes below.
 * Caller must run validateKtcQueryRequest and authorizeKtcChatgptQuery first.
 * No raw SQL, identifiers, grouping, or sorting can be supplied by the caller.
 */
async function executeProductionAggregateQuery({ queryId, filters, scope, executor = db }) {
  if (!['reports.summary','reports.by_day','reports.by_process','reports.by_shift','reports.top_products'].includes(queryId)) {
    throw Object.assign(new Error('Truy vấn tổng hợp chưa được triển khai'), { code:'QUERY_NOT_IMPLEMENTED', status:501 });
  }
  if (!filters || !scope) throw Object.assign(new Error('Thiếu bộ lọc hoặc phạm vi quyền đã xác thực'), { code:'QUERY_CONTEXT_REQUIRED', status:400 });

  const { sql: whereSql, params } = buildWhere(filters, scope);
  const selectTotals = 'COUNT(*) AS report_count, COALESCE(SUM(COALESCE(pr.tt_ok,0)),0) AS total_ok, COALESCE(SUM(COALESCE(pr.tt_ng,0)),0) AS total_ng, COALESCE(SUM(COALESCE(pr.tt_ok,0)+COALESCE(pr.tt_ng,0)),0) AS total_output';
  let sql;
  let queryParams = params;

  if (queryId === 'reports.summary') {
    sql = `SELECT ${selectTotals} FROM production_reports pr WHERE ${whereSql}`;
  } else if (queryId === 'reports.top_products') {
    const limit = filters.limit ?? 10;
    sql = `SELECT pr.product_name, COUNT(*) AS report_count, COALESCE(SUM(COALESCE(pr.tt_ok,0)),0) AS total_ok, COALESCE(SUM(COALESCE(pr.tt_ng,0)),0) AS total_ng, COALESCE(SUM(COALESCE(pr.tt_ok,0)+COALESCE(pr.tt_ng,0)),0) AS total_output FROM production_reports pr WHERE ${whereSql} GROUP BY pr.product_name ORDER BY total_output DESC, pr.product_name ASC LIMIT ?`;
    queryParams = [...params, limit];
  } else {
    const group = GROUPS[queryId];
    const join = queryId === 'reports.by_process' ? ' LEFT JOIN processes p ON p.id=pr.process_id' : '';
    sql = `SELECT ${group.select}, ${selectTotals} FROM production_reports pr${join} WHERE ${whereSql} GROUP BY ${group.group} ORDER BY ${group.order}`;
  }

  const [rows] = await executor.promise().query(sql, queryParams);
  return { query_id: queryId, filters: { from:filters.from, to:filters.to, ...(filters.process_id ? {process_id:filters.process_id} : {}) }, data: rows || [] };
}

module.exports = { executeProductionAggregateQuery };
