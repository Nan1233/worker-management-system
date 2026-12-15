'use strict';

// Preserve the exact v1 legacy snapshot projection of preloaded approved rows.
function buildLegacySnapshotDefects(rows) {
  return rows.map((row) => ({ defect_code: row.defect_code, defect_name: row.defect_name, quantity: row.quantity }));
}

function buildLegacySnapshotDeductions(rows) {
  return rows.map((row) => ({ deduction_code: row.deduction_code, deduction_name: row.deduction_name, hours: row.hours }));
}

function buildLegacyApprovedSnapshotPayload(item, approvedReportId, snapshotDefects, snapshotDeductions, machineLines) {
  return {
    report: {
      id: approvedReportId,
      source_temp_id: item.id,
      worker_id: item.worker_id,
      process_id: item.process_id,
      work_date: item.work_date,
      entry_date: item.entry_date || item.work_date,
      shift: item.shift,
      operation_type: item.operation_type ?? null,
      operation_mode: item.operation_mode ?? null,
      machine_no: item.machine_no,
      product_code: item.product_name,
      total_time: Number(item.total_time || 0),
      actual_time: Number(item.actual_time || 0),
      deduction_time: Number(item.deduction_time || 0),
      standard_output: Number(item.standard_output || 0),
      actual_output: Number(item.actual_output || 0),
      tt_ok: Number(item.tt_ok || 0),
      tt_ng: Number(item.tt_ng || 0),
      standard_version_id: item.standard_version_id || null,
      machine_standard_id: item.machine_standard_id || null,
      training_percent_snapshot: item.training_percent_snapshot ?? null,
      extra_data: require('../../shared/productionMetricPrimitives.cjs').parseExtraData(item.extra_data,true),
    },
    defects: snapshotDefects,
    deductions: snapshotDeductions,
    machineLines,
  };
}

module.exports = { buildLegacySnapshotDefects, buildLegacySnapshotDeductions, buildLegacyApprovedSnapshotPayload };
