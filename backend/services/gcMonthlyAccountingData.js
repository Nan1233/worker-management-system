'use strict';

// One historical snapshot projection for Manager and Dashboard.
// Group-era GC MACHINE parents deliberately store zero time fields; do not
// use those placeholders as attendance or participation snapshots. Each child
// represents one worker-machine participation. Attendance is separately owned
// by gc_worker_report_groups; never distribute group deductions over children.
const groupEraMachine = `UPPER(COALESCE(p.process_code,''))='GC'
                 AND UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND JSON_TYPE(JSON_EXTRACT(pr.extra_data,'$.gc_group_request_id'))='STRING'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)`;
const participationSum = (field) => `(SELECT CASE WHEN COUNT(*)<>COUNT(ml.${field}) THEN NULL
                 ELSE SUM(ml.${field}) END FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)`;
const participationGross=participationSum('machine_time_hours');
const participationDeduction=participationSum('deduction_time_hours');
const monthlyAccountingProjection = `CASE
                WHEN ${groupEraMachine} THEN GREATEST(0,${participationGross}-${participationDeduction})
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                THEN CASE WHEN UPPER(COALESCE(p.process_code,''))='GC'
                  THEN COALESCE(NULLIF(pr.actual_time,0),GREATEST(0,
                    (SELECT SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)))
                       FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                    - COALESCE(pr.deduction_time,0)),0)
                  ELSE COALESCE(NULLIF(pr.actual_time,0),(
                    SELECT SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0)))
                      FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                  ),0) END
                ELSE pr.actual_time
              END AS actual_time,
              CASE WHEN ${groupEraMachine} THEN ${participationGross}
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND UPPER(COALESCE(p.process_code,''))='GC'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                THEN (SELECT SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)))
                        FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                ELSE pr.actual_time
              END AS worker_participation_hours,
              CASE WHEN ${groupEraMachine} THEN ${participationDeduction}
                ELSE pr.deduction_time END AS worker_deduction_snapshot,
              CASE
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                 AND COALESCE(pr.standard_output,0)=0
                THEN CASE WHEN UPPER(COALESCE(p.process_code,''))='GC'
                  THEN COALESCE((
                    SELECT SUM(
                             GREATEST(0,COALESCE(ml.machine_time_hours,0))
                             * GREATEST(0,COALESCE(ml.standard_output,0))
                           )
                           / NULLIF(SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0))),0)
                      FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                  ),0)
                  ELSE COALESCE((
                    SELECT SUM(
                             GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0))
                             * GREATEST(0,COALESCE(ml.standard_output,0))
                           )
                           / NULLIF(SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0))),0)
                      FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                  ),0) END
                ELSE pr.standard_output
              END AS standard_output`;

async function loadGcMonthlyMachineAccounting(db, rows) {
  const gcMachineReports = rows.filter((report) =>
    String(report.process_code || '').trim().toUpperCase() === 'GC'
    && String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE'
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
           LEFT JOIN machine_production_events pe ON pe.id=ml.machine_event_id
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

module.exports = {monthlyAccountingProjection, loadGcMonthlyMachineAccounting};
