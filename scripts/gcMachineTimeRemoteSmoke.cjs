#!/usr/bin/env node
'use strict';

/**
 * Read-only remote GC machine-accounting smoke test.
 *
 * Talks to the TEST Cloudflare Worker, logs in as a manager, downloads the
 * company-data payload, then independently checks the GC MACHINE reports:
 *   - one physical machine event is counted once per report
 *   - machine-line fallback is used when no event is linked
 *   - legacy report-level deductions are only reused for a single machine line
 *   - invalid/missing physical hours and deductions stay unknown (NULL)
 *
 * Required environment:
 *   KTC_CLOUDFLARE_API_URL
 *   KTC_E2E_MANAGER_USERNAME
 *   KTC_E2E_MANAGER_PASSWORD
 *
 * Optional:
 *   KTC_E2E_DATE=2026-09-01
 */
const { Client } = require('./zero-cost/http.cjs');

const base = String(process.env.KTC_CLOUDFLARE_API_URL || '').replace(/\/$/, '');
const username = String(process.env.KTC_E2E_MANAGER_USERNAME || '').trim();
const password = String(process.env.KTC_E2E_MANAGER_PASSWORD || '');
const date = /^\d{4}-\d{2}-\d{2}$/.test(String(process.env.KTC_E2E_DATE || ''))
  ? String(process.env.KTC_E2E_DATE)
  : '2026-09-01';

function fail(message) {
  throw new Error(message);
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function positive(value) {
  return Math.max(0, num(value));
}

function parseArray(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Independent read-only oracle for the exported accounting payload.
 * Keep the legacy fallback rules explicit here so the smoke test does not
 * report false mismatches for old, single-line approved reports.
 */
function expectedAccounting(report, context = {}) {
  const lines = Array.isArray(report?.machineLines) ? report.machineLines : [];
  const eventLines = Array.isArray(report?.eventLines) ? report.eventLines : [];
  const eventsById = new Map(
    eventLines
      .map((event) => [Number(event?.id), event])
      .filter(([id]) => Number.isInteger(id) && id > 0)
  );

  // Mirror the production compatibility rule for old single-machine reports:
  // only explicit machine-level report fields may be used, and only when there
  // is exactly one MACHINE line with no positive line-level deduction detail.
  // Worker-credit report.deductions / deduction_time are never valid fallbacks.
  const positiveHours = (value) => Math.max(0, Number(value) || 0);
  const hasPositiveDeduction = (items) =>
    items.some((item) => positiveHours(item?.hours) > 0);
  const reportMachineDeductions = parseArray(report?.machineDeductions);
  const isLegacySingleMachine = lines.length === 1
    && String(report?.operation_mode || '').trim().toUpperCase() === 'MACHINE';
  const hasLineBreakdown = lines.some((line) =>
    hasPositiveDeduction(parseArray(line?.deductions_json))
  );
  const safeReportFallback = isLegacySingleMachine && !hasLineBreakdown
    ? reportMachineDeductions
    : [];
  const hasLegacySingleLineDeduction = isLegacySingleMachine
    && report?.machineDeductionTime !== null
    && report?.machineDeductionTime !== undefined
    && String(report.machineDeductionTime).trim() !== ''
    && !hasLineBreakdown;

  const seenEvents = context.seenEvents instanceof Set ? context.seenEvents : new Set();
  const seenDeductionKeys = context.seenDeductionKeys instanceof Set ? context.seenDeductionKeys : new Set();
  let grossHours = 0;
  let deductionHours = 0;
  let hasPhysicalEvent = false;
  let hasMissingLinkedEvent = false;
  let invalidPhysicalPair = false;

  for (const [index, line] of lines.entries()) {
    const eventId = Number(line?.machine_event_id) || 0;
    const event = eventId ? eventsById.get(eventId) : null;

    if (event) {
      hasPhysicalEvent = true;
      if (!seenEvents.has(eventId)) {
        seenEvents.add(eventId);
        const hours=event.machine_time_hours;
        grossHours = grossHours===null || hours==null || String(hours).trim()==='' || !Number.isFinite(Number(hours)) || Number(hours)<0
          ? null : grossHours+Number(hours);
      }
    } else if (eventId > 0) {
      // A broken event link is not evidence of physical time. Never replace it
      // with the worker participation time stored on the machine line.
      hasMissingLinkedEvent = true;
      grossHours=null;
    } else {
      if(grossHours!==null)grossHours+=positive(line?.excel_machine_time_hours ?? line?.machine_time_hours);
    }

    const deductionKey = eventId
      ? `EVENT:${eventId}`
      : `LINE:${Number(line?.id) || index}`;
    if (seenDeductionKeys.has(deductionKey)) continue;

    const eventDeduction = eventId
      ? (event?.physical_deduction_hours == null || !Number.isFinite(Number(event.physical_deduction_hours)) || Number(event.physical_deduction_hours)<0
        ? null : Number(event.physical_deduction_hours))
      : undefined;
    const storedLineDeductions = parseArray(line?.deductions_json);
    const lineDeductions = hasPositiveDeduction(storedLineDeductions)
      ? storedLineDeductions : safeReportFallback;
    const detailHours = lineDeductions.reduce((sum,item)=>sum+positive(item?.hours),0);
    const lineDeductionHours = eventId
      ? eventDeduction
      : Math.max(0,positive(line?.deduction_time_hours),positive(line?.adjustment_minutes)/60,
          detailHours,hasLegacySingleLineDeduction?positive(report.machineDeductionTime):0);
    const duration=eventId?event?.machine_time_hours:(line?.excel_machine_time_hours??line?.machine_time_hours);
    if(lineDeductionHours!==null&&lineDeductionHours>0&&duration!=null&&Number.isFinite(Number(duration))&&Number(duration)>=0&&lineDeductionHours>Number(duration))invalidPhysicalPair=true;
    if (!eventId && lineDeductionHours <= 0) continue;
    seenDeductionKeys.add(deductionKey);
    deductionHours=deductionHours===null || lineDeductionHours===null ? null : deductionHours+lineDeductionHours;
  }

  return {
    source: hasPhysicalEvent
      ? (hasMissingLinkedEvent ? 'MACHINE_EVENT_PARTIAL' : 'MACHINE_EVENT')
      : (hasMissingLinkedEvent ? 'MACHINE_EVENT_MISSING' : (lines.length ? 'MACHINE_LINE' : 'MACHINE_DATA_MISSING')),
    grossHours: grossHours===null?null:Number(grossHours.toFixed(6)),
    deductionHours: deductionHours===null?null:Number(deductionHours.toFixed(6)),
    netHours: invalidPhysicalPair||grossHours===null||deductionHours===null||deductionHours>grossHours?null:Number((grossHours-deductionHours).toFixed(6))
  };
}

async function main() {
  if (!base) fail('KTC_CLOUDFLARE_API_URL is required');
  if (!username || !password) {
    fail('KTC_E2E_MANAGER_USERNAME and KTC_E2E_MANAGER_PASSWORD are required');
  }

  const client = new Client(base);

  let response = await client.req('GET', '/api/health/ready');
  if (response.status !== 200 || response.data?.schemaReady !== true) {
    fail(`TEST Worker is not ready: HTTP ${response.status}`);
  }

  response = await client.req('POST', '/api/auth/login', {
    username,
    password,
    access_type: 'management'
  });
  if (response.status !== 200 || !client.token) {
    fail(`Manager login failed: HTTP ${response.status}`);
  }

  response = await client.req(
    'GET',
    `/api/reports/export-excel/company-data?date=${encodeURIComponent(date)}`
  );

  if (response.status !== 200) {
    fail(`Company data API failed: HTTP ${response.status}`);
  }

  const data = response.data?.data;
  const gc = data?.processes?.GC;
  const reports = Array.isArray(gc?.reports) ? gc.reports : [];

  if (!reports.length) {
    fail(`No GC reports returned for ${date.slice(0, 7)}`);
  }

  const results = [];
  let checked = 0;
  let machineEventReports = 0;
  let machineLineFallbackReports = 0;
  let duplicateEventLinks = 0;

  const eventContext={seenEvents:new Set(),seenDeductionKeys:new Set()};
  for (const report of reports) {
    if (String(report?.operation_mode || '').toUpperCase() !== 'MACHINE') continue;

    const actual = report.machineAccounting;
    if (!actual) {
      results.push({
        report_id: report.id,
        result: 'FAIL',
        reason: 'machineAccounting missing'
      });
      continue;
    }

    const expected = expectedAccounting(report,eventContext);
    const equivalent=(actualValue,expectedValue)=>actualValue==null||expectedValue==null
      ? actualValue==null&&expectedValue==null : Math.abs(Number(actualValue)-expectedValue)<1e-6;
    const ok=equivalent(actual.grossHours,expected.grossHours)
      && equivalent(actual.deductionHours,expected.deductionHours)
      && equivalent(actual.netHours,expected.netHours);

    const eventIds = (Array.isArray(report.machineLines) ? report.machineLines : [])
      .map((line) => Number(line?.machine_event_id))
      .filter((id) => Number.isInteger(id) && id > 0);

    const unique = new Set(eventIds);
    duplicateEventLinks += eventIds.length - unique.size;

    if (actual.source === 'MACHINE_EVENT') machineEventReports += 1;
    if (actual.source === 'MACHINE_LINE') machineLineFallbackReports += 1;

    results.push({
      report_id: report.id,
      date: String(report.work_date || '').slice(0, 10),
      worker: report.worker_code,
      machine: report.machine_no,
      source: actual.source,
      expectedGross: expected.grossHours,
      actualGross: actual.grossHours,
      expectedDeduction: expected.deductionHours,
      actualDeduction: actual.deductionHours,
      expectedNet: expected.netHours,
      actualNet: actual.netHours,
      result: ok ? 'PASS' : 'FAIL'
    });

    if (ok) checked += 1;
  }

  const failures = results.filter((row) => row.result === 'FAIL');

  console.table(results.slice(0, 100));
  console.log(JSON.stringify({
    date,
    gcReportsReturned: reports.length,
    gcMachineReports: results.length,
    checked,
    failures: failures.length,
    machineEventReports,
    machineLineFallbackReports,
    duplicateEventLinks,
    dataSource: data?.dataSource || null
  }, null, 2));

  if (failures.length) {
    console.error('KTC_GC_REMOTE_SMOKE=FAIL');
    process.exitCode = 1;
  } else {
    console.log('KTC_GC_REMOTE_SMOKE=PASS');
  }

  await client.req('POST', '/api/auth/logout', {}).catch(() => undefined);
}

if (require.main === module) {
  main().catch((error) => {
    console.error('KTC_GC_REMOTE_SMOKE_FATAL', error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = { expectedAccounting };
