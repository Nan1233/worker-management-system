'use strict';

const ProductionTemp = require('../models/productionTempModel');

const REPORT_FIELDS = Object.freeze([
  'id','work_date','shift','worker_code','full_name','process_name','process_code',
  'machine_no','product_name','tt_ok','tt_ng','actual_output','standard_output',
  'actual_time','total_time','deduction_time','tt_dinh_muc','status',
  'approved_at','created_at','updated_at','training_percent'
]);
const MACHINE_LINE_FIELDS = Object.freeze([
  'machine_code','product_code','machine_time_hours','deduction_time_hours',
  'actual_time_hours','standard_output','tt_ok','tt_ng','total_counted','total_maximum'
]);

function projectMachineLine(line) {
  const result = {};
  for (const key of MACHINE_LINE_FIELDS) {
    if (line && Object.prototype.hasOwnProperty.call(line, key)) result[key] = line[key];
  }
  if (Array.isArray(line?.defects)) {
    result.defects = line.defects.map((defect) => ({
      defect_code: defect?.defect_code ?? null,
      defect_name: defect?.defect_name ?? null,
      quantity: defect?.quantity ?? null
    }));
  }
  return result;
}

function projectReport(row) {
  const result = {};
  for (const key of REPORT_FIELDS) {
    if (row && Object.prototype.hasOwnProperty.call(row, key)) result[key] = row[key];
  }
  if (Array.isArray(row?.machine_lines)) result.machine_lines = row.machine_lines.map(projectMachineLine);
  if (Array.isArray(row?.defects)) {
    result.defects = row.defects.map((defect) => ({
      defect_code: defect?.defect_code ?? null,
      defect_name: defect?.defect_name ?? null,
      quantity: defect?.quantity ?? null
    }));
  }
  if (Array.isArray(row?.deductions)) {
    result.deductions = row.deductions.map((deduction) => ({
      deduction_code: deduction?.deduction_code ?? null,
      deduction_name: deduction?.deduction_name ?? null,
      hours: deduction?.hours ?? null
    }));
  }
  return result;
}

/**
 * Reuse the application's existing report-list model so its pending statuses,
 * split-parent exclusion, manager_processes scope, KPI enrichment and pagination
 * remain identical to the KTC manager screens. The caller must authenticate and
 * authorize the actor before calling this function.
 */
async function executeProductionReportListQuery({
  queryId, actor, filters = {}, dependencies = {}
}) {
  const method = queryId === 'reports.approved.list'
    ? 'getApproved'
    : queryId === 'reports.pending.list'
      ? 'getPending'
      : null;
  if (!method) {
    throw Object.assign(new Error('Truy vấn danh sách báo cáo chưa được triển khai'), {
      code: 'QUERY_NOT_IMPLEMENTED', status: 501
    });
  }
  if (!actor || !Number.isSafeInteger(Number(actor.id)) || Number(actor.id) <= 0) {
    throw Object.assign(new Error('Thiếu tài khoản đã xác thực'), { code: 'ACTOR_REQUIRED', status: 401 });
  }

  const model = dependencies.model || ProductionTemp;
  if (typeof model[method] !== 'function') throw new Error('Production report list model is unavailable');

  const modelFilters = {
    date_from: filters.from || null,
    date_to: filters.to || null,
    process_id: filters.process_id,
    shift: filters.shift,
    search: filters.worker_code || null,
    include_meta: false,
    pagination: {
      page: filters.page || 1,
      page_size: filters.page_size || 20,
      offset: ((filters.page || 1) - 1) * (filters.page_size || 20)
    }
  };
  const data = await model[method](
    Number(actor.id),
    modelFilters,
    String(actor.role || '').toLowerCase() === 'admin'
  );

  return {
    query_id: queryId,
    filters: { ...filters },
    data: (data?.items || []).map(projectReport),
    pagination: data?.pagination || null
  };
}

module.exports = { executeProductionReportListQuery, projectReport };
