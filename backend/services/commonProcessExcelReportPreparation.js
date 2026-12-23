'use strict';

const { expandGiaCongMachineLines } = require('./gcCommonProcessExcelRows');
const { resolveReportExportTimes } = require('./commonProcessExportTimes');

function finiteNumber(value) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

const { normalizeDateKey: dateKey } = require('../../shared/excelDateKey.cjs');

function compareReportsForExport(left, right) {
  const dateComparison = dateKey(left.work_date).localeCompare(dateKey(right.work_date));
  if (dateComparison) return dateComparison;

  const workerComparison = String(left.worker_code || '').localeCompare(
    String(right.worker_code || ''),
    undefined,
    { numeric: true }
  );
  if (workerComparison) return workerComparison;

  const reportComparison = Number(left.id) - Number(right.id);
  if (reportComparison) return reportComparison;

  return finiteNumber(left._gcMachineLineId) - finiteNumber(right._gcMachineLineId);
}

function prepareCommonProcessExcelReports(reports) {
  // Deduplicate parent identities BEFORE expanding GC worker-machine pairs.
  // Legacy callers without a report ID retain their original rows.
  const seenIds = new Set();
  const uniqueReports = (reports || []).filter(report => {
    if ((Number(report.process_id)===9 || String(report.process_code||'').toUpperCase()==='SX3') && report.status != null && report.status !== 'approved') return false;
    const id = Number(report.id);
    if (!Number.isSafeInteger(id) || id <= 0) return true;
    if (seenIds.has(id)) return false;
    seenIds.add(id);
    return true;
  });
  const reportList = expandGiaCongMachineLines(uniqueReports).sort(compareReportsForExport);

  for (const report of reportList) {
    if (!report.excelExportTimes) {
      report.excelExportTimes = resolveReportExportTimes(report);
    }
  }

  // Physical totals are additive only once per event. Participation times
  // remain untouched on every worker row, including shared machines.
  const seenPhysicalEvents = new Set();
  for (let index = 0; index < reportList.length; index += 1) {
    const report = reportList[index];
    const eventId = Number(report._gcMachineEventId);
    if (!Number.isSafeInteger(eventId) || eventId <= 0) continue;
    const duplicate = seenPhysicalEvents.has(eventId);
    seenPhysicalEvents.add(eventId);
    const hours = report._gcPhysicalHours;
    const physicalHours = hours == null || hours === '' || !Number.isFinite(Number(hours)) || Number(hours)<0
      ? null : Number(hours);
    reportList[index] = {
      ...report,
      _gcPhysicalEventDuplicate: duplicate,
      _gcAggregatePhysicalHours: duplicate ? 0 : physicalHours
    };
  }

  return reportList;
}

module.exports = { dateKey, prepareCommonProcessExcelReports };
