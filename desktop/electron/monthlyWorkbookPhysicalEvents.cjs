"use strict";

// Physical event metadata belongs to the XLSX audit layer, not layout rendering.
// Reuse the workbook's converters for unchanged number/string semantics.
function createPhysicalMachineMetadata({ asText, asNumber }) {
  // Only the approved physical event owns this snapshot. Participant
  // deductions are worker credits, not evidence of machine downtime.
  function machineEventDeductionSnapshot(event) {
    const raw = event?.physical_deduction_hours;
    const hours = raw == null || String(raw).trim() === '' ? null : asNumber(raw);
    if (hours === null || !Number.isFinite(hours) || hours < 0) {
      return { hours: null, detailsJson: null, status: 'PHYSICAL_DEDUCTION_UNKNOWN' };
    }
    const grossRaw = event?.machine_time_hours;
    const gross = grossRaw == null || String(grossRaw).trim() === '' ? null : asNumber(grossRaw);
    if (gross === null || !Number.isFinite(gross) || gross < 0 || hours > gross) {
      return { hours: null, detailsJson: null, status: 'PHYSICAL_DEDUCTION_UNKNOWN' };
    }
    // The API has a physical total, not an authoritative physical breakdown.
    return { hours, detailsJson: null, status: hours === 0
      ? 'NO_DEDUCTION_RECORDED' : 'TOTAL_ONLY_NO_BREAKDOWN' };
  }

  // Missing physical snapshots must remain blank in the audit worksheet.
  // Number(null) === 0 would otherwise manufacture an approved zero quantity.
  const physicalNumber = value => value == null || String(value).trim() === ''
    ? null : (() => { const number = asNumber(value); return Number.isFinite(number) && number >= 0 ? number : null; })();
  // Production quantities are nonnegative whole units. Hours and standards may
  // be fractional, but negative/unsafe values are not approved physical facts.
  const physicalQuantity = value => {
    const number = physicalNumber(value);
    return number !== null && Number.isSafeInteger(number) ? number : null;
  };

  function addPhysicalMachineEventsMetadata(workbook, processData) {
    const existing = workbook.getWorksheet('_KTC_MACHINE_EVENTS');
    if (existing) workbook.removeWorksheet(existing.id);
    const sheet = workbook.addWorksheet('_KTC_MACHINE_EVENTS');
    sheet.state = 'veryHidden';
    sheet.addRow([
      'event_id','work_date','shift','machine_id','machine_code','product_code',
      'physical_ok','physical_ng','physical_counted_output','physical_total_output',
      'machine_time_hours','maximum_output','standard_output',
      'status','machine_deduction_hours','machine_deductions_json','machine_deduction_status',
      'physical_ledger_scope'
    ]);

    const seen = new Set();
    for (const event of processData?.physicalMachineEvents || []) {
      const id = Number(event?.id);
      // Never silently omit an invalid physical event or render an unapproved
      // snapshot as if it were part of the approved machine ledger.
      if (!Number.isSafeInteger(id) || id <= 0
          || String(event?.status || '').trim().toLowerCase() !== 'approved') {
        throw new Error('Invalid approved physical machine event in Excel metadata');
      }
      if (seen.has(id)) continue;
      seen.add(id);
      const deduction = machineEventDeductionSnapshot(event);
      sheet.addRow([
        id, event.work_date || null, asText(event.shift), Number(event.machine_id || 0) || null,
        asText(event.machine_code), asText(event.product_code),
        physicalQuantity(event.physical_ok_quantity), physicalQuantity(event.physical_ng_quantity),
        physicalQuantity(event.physical_counted_output), physicalQuantity(event.physical_total_output),
        physicalNumber(event.machine_time_hours), physicalNumber(event.maximum_output),
        physicalNumber(event.standard_output),
        asText(event.status), deduction.hours, deduction.detailsJson, deduction.status,
        asText(processData?.physicalMachineEventsScope || 'UNSPECIFIED')
      ]);
    }
    return sheet;
  }


  return { machineEventDeductionSnapshot, addPhysicalMachineEventsMetadata };
}

module.exports = { createPhysicalMachineMetadata };
