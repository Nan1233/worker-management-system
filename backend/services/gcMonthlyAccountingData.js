'use strict';

// One historical snapshot projection for Manager and Dashboard.
const monthlyAccountingProjection = `CASE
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
              CASE
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND UPPER(COALESCE(p.process_code,''))='GC'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                THEN (SELECT SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)))
                        FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                ELSE pr.actual_time
              END AS worker_participation_hours,
              pr.deduction_time AS worker_deduction_snapshot,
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
  const ids=gcMachineReports.map(r=>Number(r.id)).filter(id=>Number.isSafeInteger(id)&&id>0);
  if(ids.length){
    const [groups]=await db.promise().query(
      `SELECT pr.id,g.worker_id,g.gc_group_request_id,g.worker_total_hours,g.worker_deduction_hours
       FROM production_reports pr JOIN gc_worker_report_groups g
       ON g.worker_id=pr.worker_id AND g.process_id=pr.process_id AND g.work_date=pr.work_date
       AND BINARY g.gc_group_request_id=BINARY JSON_UNQUOTE(JSON_EXTRACT(pr.extra_data,'$.gc_group_request_id'))
       WHERE pr.id IN (${ids.map(()=>'?').join(',')})`,ids);
    const byId=new Map(groups.map(g=>[Number(g.id),g]));
    for(const report of gcMachineReports){
      const g=byId.get(Number(report.id));
      if(g)report.gcWorkerGroup={key:JSON.stringify([Number(g.worker_id),Buffer.isBuffer(g.gc_group_request_id)?g.gc_group_request_id.toString('hex'):String(g.gc_group_request_id)]),gross:g.worker_total_hours,deduction:g.worker_deduction_hours};
    }
  }
  return {gcMachineReports, machineEventsById};
}

module.exports = {monthlyAccountingProjection, loadGcMonthlyMachineAccounting};
