'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { localSqlIntegrationConfig, verifyScratchDatabase } = require('./helpers/localSqlIntegrationConfig.cjs');

const { buildGiaCongMachineAccounting } = require('../services/giaCongMachineAccounting');
const { expectedAccounting } = require('../../scripts/gcMachineTimeRemoteSmoke.cjs');

test('GC local synthetic SQL integration: physical machine time and deductions match stored rows', {
  skip: process.env.KTC_IT_ALLOW_LOCAL_SQL !== 'YES' ? 'Explicit local SQL opt-in required' : false
}, async () => {
  const config = localSqlIntegrationConfig();
  const db = require('mysql2').createPool(config);
  const month = /^\d{4}-\d{2}$/.test(String(process.env.KTC_GC_TEST_MONTH || ''))
    ? String(process.env.KTC_GC_TEST_MONTH)
    : '2026-09';

  const start = month + '-01';
  const [year, mon] = month.split('-').map(Number);
  const nextDate = new Date(Date.UTC(year, mon, 1));
  const next = nextDate.toISOString().slice(0, 10);

  try {
    await verifyScratchDatabase(db, config);
    const [reports] = await db.promise().query(
      `SELECT pr.id, pr.work_date, pr.shift, pr.worker_id, pr.operation_mode,
              pr.machine_no, pr.total_time, pr.actual_time, pr.deduction_time,
              w.worker_code, p.process_code
         FROM production_reports pr
         JOIN workers w ON w.id = pr.worker_id
         JOIN processes p ON p.id = pr.process_id
        WHERE UPPER(TRIM(p.process_code)) = 'GC'
          AND UPPER(TRIM(COALESCE(pr.operation_mode, ''))) = 'MACHINE'
          AND LOWER(TRIM(COALESCE(pr.status, ''))) = 'approved'
          AND pr.work_date >= ? AND pr.work_date < ?
        ORDER BY pr.work_date DESC, pr.id DESC
        LIMIT 500`,
      [start, next]
    );

    assert.ok(reports.length > 0, `No approved GC MACHINE reports found for ${month}`);

    const reportIds = reports.map((row) => Number(row.id));
    const placeholders = reportIds.map(() => '?').join(',');

    const [lines] = await db.promise().query(
      `SELECT id, report_id, machine_event_id, machine_code,
              machine_time_hours, deduction_time_hours, deductions_json
         FROM production_report_machine_lines
        WHERE report_id IN (${placeholders})
        ORDER BY report_id, sort_order, id`,
      reportIds
    );

    const eventIds = [...new Set(
      lines.map((row) => Number(row.machine_event_id)).filter((id) => Number.isInteger(id) && id > 0)
    )];

    let events = [];
    if (eventIds.length) {
      const eventPlaceholders = eventIds.map(() => '?').join(',');
      [events] = await db.promise().query(
        `SELECT id, machine_code, work_date, shift, status, machine_time_hours, physical_deduction_hours
           FROM machine_production_events
          WHERE status='approved' AND id IN (${eventPlaceholders})`,
        eventIds
      );
    }

    const linesByReport = new Map();
    for (const line of lines) {
      const id = Number(line.report_id);
      if (!linesByReport.has(id)) linesByReport.set(id, []);
      linesByReport.get(id).push(line);
    }

    const eventsById = new Map(events.map((row) => [Number(row.id), row]));

    let checked = 0;
    let physicalEventCases = 0;
    let fallbackCases = 0;
    let duplicateLinksChecked = 0;

    for (const report of reports) {
      const reportLines = linesByReport.get(Number(report.id)) || [];

      const physicalEventIds = reportLines
        .map((line) => Number(line.machine_event_id))
        .filter((id) => Number.isInteger(id) && id > 0);

      const uniquePhysicalEventIds = [...new Set(physicalEventIds)];
      duplicateLinksChecked += physicalEventIds.length - uniquePhysicalEventIds.length;

      const relevantEvents=uniquePhysicalEventIds.map(id=>eventsById.get(id)).filter(Boolean);
      const expected=expectedAccounting({
        ...report,operation_mode:'MACHINE',machineLines:reportLines,eventLines:relevantEvents
      });
      const result=buildGiaCongMachineAccounting({
        ...report,machineLines:reportLines
      },eventsById);
      assert.equal(result.grossHours,expected.grossHours,`GC report ${report.id}: grossHours mismatch`);
      assert.equal(result.deductionHours,expected.deductionHours,`GC report ${report.id}: physical deduction mismatch`);
      assert.equal(result.netHours,expected.netHours,`GC report ${report.id}: net hours mismatch`);
      const hasPhysicalEvent=relevantEvents.length>0;

      if (hasPhysicalEvent) physicalEventCases += 1;
      else fallbackCases += 1;
      checked += 1;
    }

    assert.ok(checked > 0, `No approved GC MACHINE reports were checked for ${month}`);

    console.table([{
      month,
      approvedGcMachineReports: reports.length,
      reportsChecked: checked,
      physicalEventReports: physicalEventCases,
      machineLineFallbackReports: fallbackCases,
      duplicateEventLinksWithinReport: duplicateLinksChecked
    }]);
  } finally {
    await db.promise().end();
  }
});
