'use strict';

const db = require('../config/db');
const { scopeSql } = require('./processAuthorizationService');

const BASE_REPORT_WHERE = [
  "LOWER(TRIM(COALESCE(pr.status,'')))='approved'",
  'pr.work_date >= ?',
  'pr.work_date <= ?',
  "NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id'))=CAST(pr.id AS CHAR))"
];

function buildReportWhere(filters, scope) {
  const where = [...BASE_REPORT_WHERE];
  const params = [filters.from, filters.to];
  if (filters.process_id !== undefined) {
    where.push('pr.process_id=?');
    params.push(filters.process_id);
  }
  const scoped = scopeSql(scope, 'pr.process_id');
  if (scoped.clause) {
    where.push(scoped.clause.replace(/^\\s*AND\\s+/i, ''));
    params.push(...scoped.params);
  }
  return { sql: where.join(' AND '), params };
}

/**
 * Quality reporting reads approved reports only. Defect totals come from the
 * authoritative production_report_defects rows, not the cached pr.tt_ng field.
 * Caller must validate the request and authorize the actor before execution.
 */
async function executeProductionQualityQuery({
  queryId, filters, scope, executor = db
}) {
  const supported = new Set([
    'quality.ok_ng.summary',
    'quality.defects.by_type',
    'quality.defects.by_process'
  ]);
  if (!supported.has(queryId)) {
    throw Object.assign(new Error('Truy vấn chất lượng chưa được triển khai'), {
      code: 'QUERY_NOT_IMPLEMENTED', status: 501
    });
  }
  if (!filters || !scope) {
    throw Object.assign(new Error('Thiếu bộ lọc hoặc phạm vi quyền đã xác thực'), {
      code: 'QUERY_CONTEXT_REQUIRED', status: 400
    });
  }

  const { sql: whereSql, params } = buildReportWhere(filters, scope);
  let sql;
  let queryParams = params;

  if (queryId === 'quality.ok_ng.summary') {
    sql = `SELECT
      COUNT(*) AS report_count,
      COALESCE(SUM(COALESCE(pr.tt_ok,0)),0) AS total_ok,
      COALESCE(SUM(COALESCE(defect_totals.total_ng,0)),0) AS total_ng,
      COALESCE(SUM(COALESCE(pr.tt_ok,0)+COALESCE(defect_totals.total_ng,0)),0) AS total_output
    FROM production_reports pr
    LEFT JOIN (
      SELECT d.report_id, SUM(GREATEST(COALESCE(d.quantity,0),0)) AS total_ng
      FROM production_report_defects d
      GROUP BY d.report_id
    ) defect_totals ON defect_totals.report_id=pr.id
    WHERE ${whereSql}`;
  } else if (queryId === 'quality.defects.by_type') {
    sql = `SELECT
      dt.id AS defect_type_id, dt.defect_code, dt.defect_name, dt.sort_order,
      COUNT(DISTINCT d.report_id) AS report_count,
      COALESCE(SUM(GREATEST(COALESCE(d.quantity,0),0)),0) AS total_ng
    FROM production_reports pr
    INNER JOIN production_report_defects d ON d.report_id=pr.id
    INNER JOIN defect_types dt ON dt.id=d.defect_type_id
    WHERE ${whereSql}
      AND dt.status='active'
      AND (? IS NULL OR dt.defect_code=?)
    GROUP BY dt.id,dt.defect_code,dt.defect_name,dt.sort_order
    ORDER BY total_ng DESC,dt.sort_order ASC,dt.id ASC`;
    queryParams = [...params, filters.defect_code ?? null, filters.defect_code ?? null];
  } else {
    sql = `SELECT
      p.id AS process_id,p.process_code,p.process_name,
      COUNT(DISTINCT d.report_id) AS report_count,
      COALESCE(SUM(GREATEST(COALESCE(d.quantity,0),0)),0) AS total_ng
    FROM production_reports pr
    INNER JOIN processes p ON p.id=pr.process_id
    INNER JOIN production_report_defects d ON d.report_id=pr.id
    INNER JOIN defect_types dt ON dt.id=d.defect_type_id
    WHERE ${whereSql}
      AND dt.status='active'
      AND (? IS NULL OR dt.defect_code=?)
    GROUP BY p.id,p.process_code,p.process_name
    ORDER BY total_ng DESC,p.process_name ASC,p.id ASC`;
    queryParams = [...params, filters.defect_code ?? null, filters.defect_code ?? null];
  }

  const [rows] = await executor.promise().query(sql, queryParams);
  return {
    query_id: queryId,
    filters: {
      from: filters.from,
      to: filters.to,
      ...(filters.process_id ? { process_id: filters.process_id } : {}),
      ...(filters.defect_code ? { defect_code: filters.defect_code } : {})
    },
    data: rows || []
  };
}

module.exports = { executeProductionQualityQuery };
