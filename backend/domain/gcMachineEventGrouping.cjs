'use strict';

// Group machine event references per worker report. The same physical event
// may belong to multiple workers, but duplicate line references inside one
// report must not inflate its physical event envelope.
function groupEventIdsByReport(machineLineRows) {
  const result = new Map();
  for (const line of Array.isArray(machineLineRows) ? machineLineRows : []) {
    const reportId = Number(line?.report_id);
    const eventId = Number(line?.machine_event_id);
    if (!Number.isSafeInteger(reportId) || reportId <= 0
        || !Number.isSafeInteger(eventId) || eventId <= 0) continue;
    if (!result.has(reportId)) result.set(reportId, new Set());
    result.get(reportId).add(eventId);
  }
  return result;
}

module.exports = { groupEventIdsByReport };
