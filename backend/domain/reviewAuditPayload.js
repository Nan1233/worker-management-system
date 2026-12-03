'use strict';

function buildRejectedReportActivity(row, cleanReason, reviewerId) {
  return {
    userId: reviewerId,
    action: "REPORT_REJECTED",
    entityType: "temp_report",
    entityId: row.id,
    description: `Từ chối báo cáo #${row.id}: ${cleanReason}`,
    metadata: { reason: cleanReason, worker_id: row.worker_id, process_id: row.process_id },
  };
}

function buildApprovedPostCommitActivities(item, approvedReportId, reviewerId) {
  return [
    {
      userId: reviewerId,
      action: "REPORT_APPROVED",
      entityType: "temp_report",
      entityId: item.id,
      description: `Duyệt báo cáo thành công #${approvedReportId}`,
      metadata: { approved_report_id: approvedReportId },
    },
    {
      userId: reviewerId,
      action: "REPORT_CREATED",
      entityType: "approved_report",
      entityId: approvedReportId,
      description: `Tạo báo cáo đã duyệt từ #${item.id}`,
      metadata: { temp_report_id: item.id },
    },
    {
      userId: reviewerId,
      action: "REPORT_APPROVED",
      entityType: "approved_report",
      entityId: approvedReportId,
      description: `Duyệt báo cáo #${item.id} thành báo cáo đã duyệt #${approvedReportId}`,
      metadata: {
        temp_report_id: item.id,
        approved_report_id: approvedReportId,
        worker_id: item.worker_id,
        process_id: item.process_id,
        work_date: item.work_date,
        shift: item.shift,
      },
    },
  ];
}

module.exports = { buildRejectedReportActivity, buildApprovedPostCommitActivities };
