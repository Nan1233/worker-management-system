const { query } = require("./productionTempModelShared");

async function findExisting({ workerId, workDate, shift, workType, processId }, executor) {
  const params = [workerId, processId, workDate, shift, workType];
  const tempRows = await query(executor, `SELECT id, status, work_date, shift, machine_no, product_name, created_at, updated_at, 'temp' AS report_type FROM production_reports_temp WHERE worker_id = ? AND process_id = ? AND work_date = ? AND shift = ? AND UPPER(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.work_type')), '')) = UPPER(?) AND status IN ('pending', 'need_fix') ORDER BY id DESC LIMIT 1`, params);
  if (tempRows[0]) return tempRows[0];
  const approvedRows = await query(executor, `SELECT id, status, work_date, shift, machine_no, product_name, created_at, updated_at, 'approved' AS report_type FROM production_reports WHERE worker_id = ? AND process_id = ? AND work_date = ? AND shift = ? AND UPPER(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.work_type')), '')) = UPPER(?) AND status <> 'deleted' ORDER BY id DESC LIMIT 1`, params);
  return approvedRows[0] || null;
}

async function recordCreateActivity(connection, params) {
  return query(connection, `INSERT INTO activity_logs (user_id, action, entity_type, entity_id, description, metadata_json, ip_address, user_agent) VALUES (?, 'CREATE_REPORT', 'temp_report', ?, ?, ?, ?, ?)`, params);
}

module.exports = { findExisting, recordCreateActivity };
