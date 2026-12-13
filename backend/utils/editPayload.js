'use strict';
// The edit controller validates against current-row data merged with the request body (so partial
// payloads validate), but it must only WRITE child collections the client actually sent. Otherwise
// the "current" fallback (a merged view that also contains machine-line and legacy-column defects)
// would be written back into the worker-declared parent tables, wiping or polluting them.
const CHILD_COLLECTIONS = ["defects", "deductions"];

function omitUnsentCollections(body, update) {
  const source = body && typeof body === "object" ? body : {};
  const next = { ...update };
  for (const key of CHILD_COLLECTIONS) {
    if (!Object.prototype.hasOwnProperty.call(source, key) || source[key] === undefined || source[key] === null) delete next[key];
  }
  return next;
}

// Parent columns the controller derives from machine lines. When the client did not send machine_lines the
// controller re-validates the STORED lines only to apply policy checks; its re-derived totals (standards are
// re-resolved for today's date) must not overwrite stored lines or the parent columns that mirror them.
const MACHINE_DERIVED_FIELDS = [
  "machine_lines", "machine_no", "product_name", "standard_output", "actual_output", "tt_ok", "tt_ng",
  "standard_version_id", "machine_standard_id", "operation_mode",
];

function preserveStoredMachineData(body, update) {
  const source = body && typeof body === "object" ? body : {};
  if (Object.prototype.hasOwnProperty.call(source, "machine_lines")) return update;
  if (!Array.isArray(update?.machine_lines) || update.machine_lines.length === 0) return update;
  const next = { ...update };
  for (const key of MACHINE_DERIVED_FIELDS) delete next[key];
  return next;
}

// JSON columns may be returned as objects by mysql2. String(object) collapses
// all metadata values to "[object Object]", hiding real edits such as F=1 -> 0.
const { serializeExtraData } = require("./serializeReportExtraData");
function pendingEditableValueChanged(field, before, after) {
  if (field === "extra_data") return serializeExtraData(before) !== serializeExtraData(after);
  return String(before ?? "") !== String(after ?? "");
}
function pendingEditableSqlValue(field, value) {
  return field === "extra_data" ? serializeExtraData(value) : value;
}
// Persisted EP lines store gross and deduction hours, not the input DTO's
// actual_time_hours. Only callers with server-loaded rows may use this adapter.
function hydrateStoredEpMachineLines(lines) {
  const valid = value => (typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()))) && Number.isFinite(Number(value)) && Number(value) >= 0;
  return (lines || []).map(line => {
    if (line.actual_time_hours != null || !valid(line.machine_time_hours) || !valid(line.deduction_time_hours)) return line;
    const gross = Number(line.machine_time_hours), deduction = Number(line.deduction_time_hours);
    if (deduction > gross) return line;
    return {...line, actual_time_hours: Number((gross - deduction).toFixed(4))};
  });
}
module.exports = { hydrateStoredEpMachineLines, omitUnsentCollections, preserveStoredMachineData, pendingEditableValueChanged, pendingEditableSqlValue };
