'use strict';

const db = require('../config/db');
const { scopeSql } = require('./processAuthorizationService');

function queryError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status, statusCode: status, isPublic: true });
}

function processFilter(filters, scope, column = 'p.id') {
  const clauses = [];
  const params = [];
  if (filters.process_id !== undefined) {
    clauses.push(`${column}=?`);
    params.push(filters.process_id);
  }
  const scoped = scopeSql(scope, column);
  if (scoped.clause) {
    clauses.push(scoped.clause.replace(/^\\s*AND\\s+/i, ''));
    params.push(...scoped.params);
  }
  return { sql: clauses.length ? clauses.join(' AND ') : '1=1', params };
}

/**
 * Read-only KTC master-data queries. The caller must run request validation,
 * permission checks and resolve the actor's process scope before invoking.
 */
async function executeKtcMasterDataQuery({
  queryId, filters = {}, scope, actor, executor = db, dependencies = {}
}) {
  const supported = new Set([
    'workers.directory', 'machines.by_process',
    'standards.by_process', 'standards.resolve'
  ]);
  if (!supported.has(queryId)) throw queryError('QUERY_NOT_IMPLEMENTED', 'Truy vấn danh mục chưa được triển khai', 501);
  if (!scope || !actor) throw queryError('QUERY_CONTEXT_REQUIRED', 'Thiếu người dùng hoặc phạm vi quyền đã xác thực');

  if (queryId === 'workers.directory') {
    if (String(actor.role).toLowerCase() === 'admin') {
      const params = [];
      const codeClause = filters.worker_code ? 'WHERE TRIM(w.worker_code)=?' : '';
      if (filters.worker_code) params.push(filters.worker_code.trim());
      const [rows] = await executor.promise().query(`
        SELECT w.worker_code,u.full_name,w.department,w.position,w.status
        FROM workers w
        INNER JOIN users u ON u.id=w.user_id
        ${codeClause}
        ORDER BY CASE WHEN w.status='active' THEN 0 ELSE 1 END,u.full_name,w.worker_code
        LIMIT 100
      `, params);
      return { query_id: queryId, data: rows || [] };
    }
    const params = [actor.id];
    const workerCodeClause = filters.worker_code ? ' AND TRIM(w.worker_code)=?' : '';
    if (filters.worker_code) params.push(filters.worker_code.trim());
    const processClause = filters.process_id !== undefined ? ' AND wp.process_id=?' : '';
    if (filters.process_id !== undefined) params.push(filters.process_id);
    const scoped = scopeSql(scope, 'wp.process_id');
    params.push(...scoped.params);
    const [rows] = await executor.promise().query(`
      SELECT DISTINCT w.worker_code,u.full_name,w.department,w.position,w.status
      FROM workers w
      INNER JOIN users u ON u.id=w.user_id
      INNER JOIN worker_processes wp ON wp.worker_id=w.id
      INNER JOIN manager_processes mp ON mp.process_id=wp.process_id AND mp.manager_id=?
      WHERE 1=1 ${workerCodeClause} ${processClause} ${scoped.clause}
      ORDER BY CASE WHEN w.status='active' THEN 0 ELSE 1 END,u.full_name,w.worker_code
      LIMIT 100
    `, params);
    return { query_id: queryId, data: rows || [] };
  }

  if (queryId === 'machines.by_process' || queryId === 'standards.by_process' || queryId === 'standards.resolve') {
    const processId = Number(filters.process_id);
    if (!Number.isSafeInteger(processId) || processId <= 0) {
      throw queryError('PROCESS_ID_REQUIRED', 'Truy vấn này bắt buộc có process_id');
    }
    if (scope.type !== 'ALL' && (!scope.processIds || !scope.processIds.has(processId))) {
      throw queryError('PROCESS_SCOPE_FORBIDDEN', 'Công đoạn nằm ngoài phạm vi được phân quyền', 403);
    }
  }

  if (queryId === 'machines.by_process') {
    const [rows] = await executor.promise().query(`
      SELECT m.machine_code,m.machine_name,p.process_code,m.status,
             COALESCE(m.is_automatic,0) AS is_automatic,
             COALESCE(m.max_workers_per_machine,1) AS max_workers_per_machine,
             COALESCE(m.output_basis,'PRODUCT') AS output_basis
      FROM machines m
      INNER JOIN processes p ON p.id=m.process_id
      WHERE m.process_id=? AND m.status='active' AND p.status='active'
      ORDER BY m.machine_code
    `, [filters.process_id]);
    return { query_id: queryId, process_id: filters.process_id, data: rows || [] };
  }

  if (queryId === 'standards.by_process') {
    const [rows] = await executor.promise().query(`
      SELECT ps.product_code,ps.work_type,ps.standard_output,
             COALESCE(ps.exclude_kqd_from_tt,0) AS exclude_kqd_from_tt,
             EXISTS(
               SELECT 1 FROM product_machine_standards pms
               WHERE pms.process_id=ps.process_id
                 AND pms.product_code=ps.product_code AND pms.is_active=1
             ) AS has_machine_specific_standard,
             COALESCE((
               SELECT GROUP_CONCAT(DISTINCT m.machine_code ORDER BY m.machine_code SEPARATOR ',')
               FROM product_machine_standards pms2
               INNER JOIN machines m ON m.id=pms2.machine_id
                 AND m.process_id=pms2.process_id AND m.status='active'
               WHERE pms2.process_id=ps.process_id
                 AND pms2.product_code=ps.product_code AND pms2.is_active=1
             ),'') AS eligible_machine_codes
      FROM product_standards ps
      INNER JOIN processes p ON p.id=ps.process_id
      WHERE ps.process_id=? AND ps.status='active' AND p.status='active'
        AND (ps.standard_output>0 OR
          (UPPER(TRIM(p.process_code))='GC'
           AND UPPER(TRIM(ps.product_code)) IN ('XUATNHAP','KTCD','TAIPP')))
      ORDER BY ps.product_code,ps.id
      LIMIT 500
    `, [filters.process_id]);
    return { query_id: queryId, process_id: filters.process_id, data: rows || [] };
  }

  const resolver = dependencies.resolveStandard ||
    require('./productStandardLookupService').resolveByMachineAndProduct;
  const resolved = await resolver(
    filters.process_id, filters.machine_code, filters.product_code, filters.work_date
  );
  if (!resolved) throw queryError('STANDARD_NOT_FOUND', 'Không tìm thấy định mức cho máy và sản phẩm', 404);
  const output = Number(resolved.resolved_output_per_hour);
  if (!Number.isFinite(output) || output <= 0) {
    throw queryError('INVALID_STANDARD_VALUE', 'Định mức trả về không hợp lệ', 422);
  }
  return {
    query_id: queryId,
    data: {
      process_id: resolved.process_id,
      product_code: resolved.product_code,
      machine_code: resolved.machine_code,
      standard_time_seconds: resolved.standard_time_seconds == null ? null : Number(resolved.standard_time_seconds),
      resolved_output_per_hour: output,
      standard_source: resolved.standard_source
    }
  };
}

module.exports = { executeKtcMasterDataQuery };
