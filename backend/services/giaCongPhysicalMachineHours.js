'use strict';

// Count a physical machine event once even when multiple workers share it.
// A missing linked event is not replaced with worker participation hours.
function addGiaCongPhysicalMachineHours({ line, events, seenEvents, grossHours }) {
  const eventId = Number(line.machine_event_id) || 0;
  const event = eventId ? events.get(eventId) : null;
  if (event) {
    if (!seenEvents.has(eventId)) {
      seenEvents.add(eventId);
      const hours=event.machine_time_hours;
      grossHours = grossHours === null || hours == null || String(hours).trim()==='' || !Number.isFinite(Number(hours)) || Number(hours)<0
        ? null : grossHours + Number(hours);
    }
  } else if (eventId) {
    // A broken physical-event reference is unknown, not zero or legacy labor.
    grossHours = null;
  } else {
    // Missing or malformed legacy physical duration is not a measured zero.
    // Do not substitute worker participation or silently omit this machine.
    const hours = line.excel_machine_time_hours ?? line.machine_time_hours;
    if (grossHours !== null) {
      grossHours = hours == null || String(hours).trim() === ''
        || !Number.isFinite(Number(hours)) || Number(hours) < 0
        ? null : grossHours + Number(hours);
    }
  }
  return { grossHours, hasPhysicalEvent: Boolean(event), eventId };
}

module.exports = { addGiaCongPhysicalMachineHours };
