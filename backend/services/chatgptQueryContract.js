'use strict';

const QUERY_FILTERS = Object.freeze({
  'reports.summary': ['from','to','process_id'],
  'reports.by_day': ['from','to','process_id'],
  'reports.by_process': ['from','to','process_id'],
  'reports.by_shift': ['from','to','process_id'],
  'reports.top_products': ['from','to','process_id','limit'],
  'reports.machine_hours': ['from','to','process_id'],
  'reports.approved.list': ['from','to','process_id','shift','worker_code','page','page_size'],
  'reports.pending.list': ['from','to','process_id','shift','worker_code','page','page_size'],
  'quality.ok_ng.summary': ['from','to','process_id'],
  'quality.defects.by_type': ['from','to','process_id','defect_code'],
  'quality.defects.by_process': ['from','to','process_id','defect_code'],
  'quality.defects.by_product': ['from','to','process_id','defect_code','product_code'],
  'workers.directory': ['process_id','worker_code'],
  'machines.by_process': ['process_id'],
  'standards.by_process': ['process_id'],
  'standards.resolve': ['process_id','machine_code','product_code','work_date'],
  'reconcile.period_totals': ['period_a_from','period_a_to','period_b_from','period_b_to','process_id'],
  'reconcile.process_totals': ['period_a_from','period_a_to','period_b_from','period_b_to','process_id'],
  'reconcile.worker_totals': ['period_a_from','period_a_to','period_b_from','period_b_to','process_id'],
});

const DATE_FIELDS = ['from','to','work_date','period_a_from','period_a_to','period_b_from','period_b_to'];
const MAX_RANGE_DAYS = 31;
const MAX_PAGE = 1000;
const MAX_PAGE_SIZE = 100;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  error.status = 400;
  return error;
}

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateRange(from, to, label) {
  if (!isValidDate(from) || !isValidDate(to) || from > to) {
    throw fail('INVALID_DATE_RANGE', `Khoảng ngày ${label} không hợp lệ`);
  }
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 + 1;
  if (days > MAX_RANGE_DAYS) throw fail('DATE_RANGE_TOO_LARGE', `Khoảng ngày ${label} tối đa ${MAX_RANGE_DAYS} ngày`);
}

function boundedString(value, field, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw fail('INVALID_FILTER', `Bộ lọc ${field} không hợp lệ`);
  }
}

function validateKtcQueryRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail('INVALID_BODY', 'Dữ liệu yêu cầu không hợp lệ');
  const bodyKeys = Object.keys(body);
  if (bodyKeys.some((key) => !['query_id','filters'].includes(key)) || typeof body.query_id !== 'string') {
    throw fail('INVALID_BODY', 'Chỉ chấp nhận query_id và filters');
  }
  const allowed = QUERY_FILTERS[body.query_id];
  if (!allowed) throw fail('QUERY_NOT_ALLOWED', 'Truy vấn không nằm trong danh sách cho phép');
  const filters = body.filters;
  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) throw fail('INVALID_FILTERS', 'filters phải là object');
  if (Object.keys(filters).some((key) => !allowed.includes(key))) throw fail('FILTER_NOT_ALLOWED', 'Có bộ lọc không được hỗ trợ cho truy vấn này');

  for (const field of DATE_FIELDS) {
    if (filters[field] !== undefined && !isValidDate(filters[field])) throw fail('INVALID_DATE', `Ngày ${field} không hợp lệ`);
  }
  if (['reports.summary','reports.by_day','reports.by_process','reports.by_shift','reports.top_products','reports.machine_hours',
    'reports.approved.list','reports.pending.list','quality.ok_ng.summary','quality.defects.by_type',
    'quality.defects.by_process','quality.defects.by_product'].includes(body.query_id)) {
    if (filters.from === undefined || filters.to === undefined) throw fail('DATE_RANGE_REQUIRED', 'Cần truyền from và to');
    validateRange(filters.from, filters.to, 'báo cáo');
  }
  if (body.query_id.startsWith('reconcile.')) {
    for (const [from,to,label] of [['period_a_from','period_a_to','kỳ A'],['period_b_from','period_b_to','kỳ B']]) {
      if (filters[from] === undefined || filters[to] === undefined) throw fail('DATE_RANGE_REQUIRED', `Cần truyền đủ ngày cho ${label}`);
      validateRange(filters[from], filters[to], label);
    }
  }
  if (filters.work_date !== undefined && !isValidDate(filters.work_date)) throw fail('INVALID_DATE', 'work_date không hợp lệ');
  if (filters.process_id !== undefined && (!Number.isSafeInteger(filters.process_id) || filters.process_id <= 0)) throw fail('INVALID_PROCESS_ID', 'process_id phải là số nguyên dương');
  if (filters.page !== undefined && (!Number.isSafeInteger(filters.page) || filters.page < 1 || filters.page > MAX_PAGE)) throw fail('INVALID_PAGE', 'page không hợp lệ');
  if (filters.page_size !== undefined && (!Number.isSafeInteger(filters.page_size) || filters.page_size < 1 || filters.page_size > MAX_PAGE_SIZE)) throw fail('INVALID_PAGE_SIZE', 'page_size phải từ 1 đến 100');
  if (filters.limit !== undefined && (!Number.isSafeInteger(filters.limit) || filters.limit < 1 || filters.limit > 10)) throw fail('INVALID_LIMIT', 'limit phải từ 1 đến 10');
  for (const [field,max] of [['shift',10],['worker_code',20],['product_code',40],['machine_code',40],['defect_code',40]]) {
    if (filters[field] !== undefined) boundedString(filters[field], field, max);
  }
  if (body.query_id === 'standards.resolve' && (!filters.machine_code || !filters.product_code || !filters.work_date)) {
    throw fail('STANDARD_LOOKUP_REQUIRED', 'Cần machine_code, product_code và work_date');
  }
  return Object.freeze({ queryId: body.query_id, filters: Object.freeze({ ...filters }) });
}

module.exports = { QUERY_FILTERS, validateKtcQueryRequest };
