'use strict';

// Load participation lines and independent physical snapshots; do not project worker attendance here.
async function loadGcMonthlyMachineAccounting(db, rows) {
  const gcMachineReports = rows.filter((report) =>
    String(report.process_code || '').trim().toUpperCase() === 'GC'
    && String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE'
    && String(report.status || '').trim().toLowerCase() === 'approved'
  );
  const machineEventsById = new Map();
  if (gcMachineReports.length) {
    const reportIds = gcMachineReports.map((report) => Number(report.id)).filter((id) => Number.isSafeInteger(id) && id > 0);
    if (reportIds.length) {
      const placeholders = reportIds.map(() => '?').join(',');
      const [machineRows] = await db.promise().query(
        `SELECT ml.*, pe.id AS accounting_event_id,
                pe.machine_time_hours AS accounting_event_hours,
                pe.physical_deduction_hours AS accounting_event_deduction_hours
           FROM production_report_machine_lines ml
           LEFT JOIN machine_production_events pe ON pe.id=ml.machine_event_id AND pe.status='approved'
          WHERE ml.report_id IN (${placeholders})
          ORDER BY ml.report_id,ml.sort_order,ml.id`,
        reportIds,
      );
      const linesByReport = new Map();
      for (const machineRow of machineRows || []) {
        const reportId = Number(machineRow.report_id);
        const line = { ...machineRow };
        delete line.accounting_event_id;
        delete line.accounting_event_hours;
        delete line.accounting_event_deduction_hours;
        if (!linesByReport.has(reportId)) linesByReport.set(reportId, []);
        linesByReport.get(reportId).push(line);
        const eventId = Number(machineRow.accounting_event_id);
        if (Number.isSafeInteger(eventId) && eventId > 0) {
          machineEventsById.set(eventId, {
            id: eventId,
            machine_time_hours: machineRow.accounting_event_hours,
            physical_deduction_hours: machineRow.accounting_event_deduction_hours,
          });
        }
      }
      for (const report of gcMachineReports) report.machineLines = linesByReport.get(Number(report.id)) || [];
    }
  }
  return {gcMachineReports, machineEventsById};
}

// Both approved monthly callers use the same scoped worker-group facts.
function gcMonthlyWorkerProjection(alias) {
  if (alias !== 'r' && alias !== 'pr') throw new Error('Invalid monthly report alias');
  const machine = `UPPER(p.process_code)='GC' AND UPPER(COALESCE(${alias}.operation_mode,''))='MACHINE'`;
  return `CONCAT(g.worker_id, ':', HEX(g.gc_group_request_id)) AS monthly_worker_group_id,
    CASE WHEN ${machine} THEN CASE WHEN g.worker_total_hours IS NULL OR g.worker_deduction_hours IS NULL OR g.worker_total_hours<0 OR g.worker_deduction_hours<0 OR g.worker_deduction_hours>g.worker_total_hours THEN NULL ELSE g.worker_total_hours-g.worker_deduction_hours END ELSE ${alias}.actual_time END AS worker_participation_hours,
    CASE WHEN ${machine} THEN CASE WHEN g.worker_total_hours IS NULL OR g.worker_deduction_hours IS NULL OR g.worker_total_hours<0 OR g.worker_deduction_hours<0 OR g.worker_deduction_hours>g.worker_total_hours THEN NULL ELSE g.worker_deduction_hours END ELSE ${alias}.deduction_time END AS worker_deduction_snapshot`;
}

module.exports = {loadGcMonthlyMachineAccounting, gcMonthlyWorkerProjection};
