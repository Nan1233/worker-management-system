const { query } = require("./productionTempModelShared");

const { findExistingCvkReport } = require("./productionCvkLookupModel");

async function findExisting({ workerId, workDate, shift, workType }, executor) {
  // Reuse the historical-alias lookup within the existing locked transaction.
  return findExistingCvkReport({ workerId, workDate, shift, workType }, async (sql, params) => [await query(executor, sql, params)]);
}

async function recordCreateActivity(connection, params) {
  return query(connection, `INSERT INTO activity_logs (user_id, action, entity_type, entity_id, description, metadata_json, ip_address, user_agent) VALUES (?, 'CREATE_REPORT', 'temp_report', ?, ?, ?, ?, ?)`, params);
}

module.exports = { findExisting, recordCreateActivity };
