'use strict';

// Physical machine time is not an individual worker's shift duration.
// DECIMAL(12,4) bounds storage, not a 12-hour business limit.
function invalid(code, message, status = 422) {
  return Object.assign(new Error(message), { code, status, isPublic: true });
}
function physicalHours(value) {
  if (value === null) return null;
  if ((typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d{1,4})?$/.test(value))) ||
      !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 99999999.9999 ||
      Math.abs(Number(value) * 10000 - Math.round(Number(value) * 10000)) > 1e-4) {
    throw invalid('GC_PHYSICAL_HOURS_INVALID', 'Giờ máy vật lý không hợp lệ');
  }
  return Number(value);
}
function validatePhysicalDeduction(grossHours, value) {
  const gross = physicalHours(grossHours), deduction = physicalHours(value);
  if (gross !== null && deduction !== null && deduction > gross) {
    throw invalid('GC_DEDUCTION_EXCEEDS_GROSS', 'Giờ trừ vật lý vượt giờ máy');
  }
  return deduction;
}
function explicitPhysicalDeduction(data) {
  return Object.prototype.hasOwnProperty.call(data || {}, 'physical_deduction_hours');
}
async function assertPhysicalDeductionColumn(connection) {
  const [rows] = await connection.query(
    "SELECT 1 AS found FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='machine_production_events' AND COLUMN_NAME='physical_deduction_hours' LIMIT 1"
  );
  if (!Array.isArray(rows) || rows.length !== 1) {
    throw invalid('GC_PHYSICAL_DEDUCTION_SCHEMA_REQUIRED', 'Database chưa có migration 065; chưa thể lưu giờ trừ vật lý', 409);
  }
}
async function updatePhysicalDeduction(connection, eventId, deduction) {
  await connection.query('UPDATE machine_production_events SET physical_deduction_hours=? WHERE id=? AND process_id=1', [deduction, Number(eventId)]);
}
module.exports = { physicalHours, validatePhysicalDeduction, explicitPhysicalDeduction, assertPhysicalDeductionColumn, updatePhysicalDeduction };
