'use strict';
const { toDateKey } = require('../utils/dateKey');

function buildRejectedReportNotification(row, cleanReason) {
  return {
    userIds:[row.worker_user_id],
    payload:{
      type:"report_rejected",title:"Báo cáo đã bị từ chối",
      message:`Báo cáo ngày ${toDateKey(row.work_date)}, ca ${row.shift || "-"} bị từ chối: ${cleanReason}`,
      linkUrl:`/worker/history/${row.id}?source=pending`,entityType:"temp_report",entityId:row.id,
    },
  };
}

function buildApprovedPostCommitNotification(item, approvedReportId, workDate) {
  return {
    userIds:[item.worker_user_id],
    payload:{
      type:"report_approved",
      title:"Báo cáo đã được duyệt",
      message:`Báo cáo ngày ${workDate}, ca ${item.shift || "-"}, sản phẩm ${item.product_name || "-"} đã được duyệt.`,
      linkUrl:`/worker/history/${approvedReportId}?source=approved`,
      entityType:"approved_report",
      entityId:approvedReportId,
    },
  };
}

function createReviewNotificationDelivery(AuditService) {
async function deliverRejectedPostCommitNotifications(notifications) {
  for (const notification of notifications) {
    try { await AuditService.notifyUsers(notification.userIds,notification.payload); }
    catch (error) { console.warn(`[KTC] Post-commit rejection notification failed: ${error.message}`); }
  }
}

async function deliverApprovedPostCommitNotifications(notifications) {
  try {
    await AuditService.notifyBatch(notifications);
  } catch (error) {
    console.warn(`[KTC] Post-commit approval notification batch failed: ${error.message}`);
  }
}

  return { deliverRejectedPostCommitNotifications, deliverApprovedPostCommitNotifications };
}

module.exports = { buildRejectedReportNotification, buildApprovedPostCommitNotification, createReviewNotificationDelivery };
