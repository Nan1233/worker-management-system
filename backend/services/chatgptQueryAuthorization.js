'use strict';

const QUERY_PERMISSION = Object.freeze({
  'reports.summary': 'STATISTICS_VIEW',
  'reports.by_day': 'STATISTICS_VIEW',
  'reports.by_process': 'STATISTICS_VIEW',
  'reports.by_shift': 'STATISTICS_VIEW',
  'reports.top_products': 'STATISTICS_VIEW',
  'reports.machine_hours': 'STATISTICS_VIEW',
  'reports.approved.list': 'REPORT_APPROVED_VIEW',
  'reports.pending.list': 'REPORT_PENDING_VIEW',
  'quality.ok_ng.summary': 'STATISTICS_VIEW',
  'quality.defects.by_type': 'STATISTICS_VIEW',
  'quality.defects.by_process': 'STATISTICS_VIEW',
  'quality.defects.by_product': 'STATISTICS_VIEW',
  'workers.directory': 'USER_VIEW',
  'machines.by_process': 'MASTER_VIEW',
  'standards.by_process': 'MASTER_VIEW',
  'standards.resolve': 'MASTER_VIEW',
  'reconcile.period_totals': 'REPORT_APPROVED_VIEW',
  'reconcile.process_totals': 'REPORT_APPROVED_VIEW',
});

const MANAGER_ROLES = new Set(['admin','admin_ops','manager','lead']);
const WORKER_LEVEL_QUERIES = new Set(['reconcile.worker_totals']);

function getQueryAuthorization(queryId, actor) {
  const role = String(actor?.role || '').trim().toLowerCase();
  if (!MANAGER_ROLES.has(role)) {
    return { allowed: false, reason: 'ROLE_NOT_ALLOWED', permission: null, workerScoped: false };
  }
  if (WORKER_LEVEL_QUERIES.has(queryId)) {
    return { allowed: false, reason: 'QUERY_NOT_IN_V1', permission: null, workerScoped: false };
  }
  const permission = QUERY_PERMISSION[queryId];
  if (!permission) return { allowed: false, reason: 'QUERY_NOT_IN_V1', permission: null, workerScoped: false };
  return { allowed: true, reason: null, permission, workerScoped: false };
}

module.exports = { QUERY_PERMISSION, getQueryAuthorization };
