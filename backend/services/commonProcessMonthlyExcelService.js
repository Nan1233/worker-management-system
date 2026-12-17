'use strict';

const ExcelJS = require('exceljs');
const { parseJsonArray } = require('./machineAccountingJson');
const { calculateGiaCongMachineNetHours } = require('./giaCongMachineAccounting');
const { resolveTemplatePath, normalizeLabel } = require('./excelTemplateContractService');
const { saveCommonProcessMonthlyWorkbook } = require('./commonProcessExcelPersistence');
const { dateKey, prepareCommonProcessExcelReports } = require('./commonProcessExcelReportPreparation');
const { expandGiaCongMachineLines } = require('./gcCommonProcessExcelRows');
const { buildCommonProcessExcelRowValues } = require('./commonProcessExcelRowValues');
const { getSettingsMapsForDates } = require('./formulaSettingsService');
const {
  TEMPLATE_SHEETS,
  safeSheetName,
  groupReportsByProcessSheet,
  getProcessDetailTypes
} = require('./commonProcessExcelGrouping');
const {
  clearSheetData,
  copyTemplateStyles,
  setHeader,
  writeDateRow,
  prepareSheet
} = require('./commonProcessExcelSheetFormatting');
const { LAST_COLUMN } = require('./commonProcessExcelColumns');

const DATA_CELL_FORMATS = [
  [6, '0%'],
  [28, '0.00'],
  [29, '0.00'],
  [30, '0.00%'],
  [31, 'dd/mm/yyyy'],
  [32, '0.00'],
  [35, '0%']
];
const BOLD_DATA_COLUMNS = [30, 35];

function displayDate(value) {
  const key = dateKey(value);
  if (!key) return '';
  const [year, month, day] = key.split('-');
  return `NGÀY ${day}/${month}/${year}`;
}

function writeReportRow(sheet, rowNumber, report, deductionTypes, defectTypes, dataStyles, index) {
  copyTemplateStyles(sheet, 6, rowNumber, dataStyles);
  const row = sheet.getRow(rowNumber);
  const values = buildCommonProcessExcelRowValues(report, deductionTypes, defectTypes, index, report.calculationSettings || {});

  for (let column = 1; column <= LAST_COLUMN; column += 1) {
    row.getCell(column).value = values[column - 1] ?? null;
  }

  for (const [column, format] of DATA_CELL_FORMATS) {
    row.getCell(column).numFmt = format;
  }
  for (const column of BOLD_DATA_COLUMNS) {
    const cell = row.getCell(column);
    cell.font = { ...(cell.font || {}), bold: true };
  }
}

function writeEmptySheet(sheet, sheetName, yearMonth, styles) {
  const year = String(yearMonth).slice(0, 4);
  const month = String(yearMonth).slice(5, 7);
  writeDateRow(
    sheet,
    1,
    `BÁO CÁO CÔNG ĐOẠN – ${sheetName} – THÁNG ${month}/${year}`,
    styles.dateStyles
  );
  setHeader(sheet, 3, styles.headerStyles, [], []);
}

function writeDailyReports(sheet, reports, styles, identitySheet) {
  const { processDeductions, processDefects } = getProcessDetailTypes(reports);
  let rowNumber = 1;
  let currentDate = null;
  let dailyIndex = 0;

  for (const report of reports) {
    const reportDate = dateKey(report.work_date);
    if (reportDate !== currentDate) {
      if (currentDate !== null) rowNumber += 1; // Blank row between dates.
      writeDateRow(sheet, rowNumber, displayDate(report.work_date), styles.dateStyles);
      rowNumber += 1;
      setHeader(sheet, rowNumber, styles.headerStyles, processDeductions, processDefects);
      rowNumber += 1;
      currentDate = reportDate;
      dailyIndex = 0;
    }

    // STT is the production sequence within each date, not the physical worksheet row.
    writeReportRow(sheet, rowNumber, report, processDeductions, processDefects, styles.dataStyles, dailyIndex++);
    identitySheet.addRow([
      sheet.name, rowNumber,
      report.id ?? null, report.worker_id ?? null, report.process_id ?? null,
      report._gcMachineLineId ?? null, report._gcMachineEventId ?? null
    ]);
    rowNumber += 1;
  }

  sheet.views = [{ state: 'frozen', xSplit: 3, ySplit: 2 }];
  sheet.pageSetup = {
    ...(sheet.pageSetup || {}),
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0
  };
}

function populateWorksheet(workbook, sheetName, reports, yearMonth, identitySheet) {
  let sheet = workbook.getWorksheet(sheetName);
  if (!sheet) sheet = workbook.addWorksheet(safeSheetName(sheetName));

  const styles = prepareSheet(sheet);
  if (reports.length === 0) {
    writeEmptySheet(sheet, sheetName, yearMonth, styles);
    return;
  }
  writeDailyReports(sheet, reports, styles, identitySheet);
}

async function buildCommonProcessMonthlyWorkbook(reports, yearMonth, options = {}) {
  const templatePath = await resolveTemplatePath();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(templatePath);

  // Capture parent details before GC expansion or display normalization.
  const reportDetails = workbook.addWorksheet('_KTC_REPORT_DETAILS_V1');
  reportDetails.state = 'veryHidden';
  reportDetails.addRow(['report_id', 'detail_kind', 'detail_type_id', 'value']);
  const lineDetails = workbook.addWorksheet('_KTC_MACHINE_LINE_DETAILS_V1');
  lineDetails.state = 'veryHidden';
  lineDetails.addRow(['report_id', 'machine_line_id', 'machine_event_id', 'detail_kind', 'detail_type_id', 'value']);
  // Legacy report-level machine deductions are not physical event details.
  const legacyMachineDetails = workbook.addWorksheet('_KTC_LEGACY_MACHINE_DEDUCT_V1');
  legacyMachineDetails.state = 'veryHidden';
  legacyMachineDetails.addRow(['report_id', 'deduction_type_id', 'hours']);
  const seenDetailReports = new Set();
  for (const report of reports || []) {
    if ((Number(report.process_id) === 9 || String(report.process_code || '').toUpperCase() === 'SX3')
        && report.status != null && report.status !== 'approved') continue;
    const id = Number(report.id);
    if (!Number.isSafeInteger(id) || id <= 0 || seenDetailReports.has(id)) continue;
    seenDetailReports.add(id);
    for (const detail of parseJsonArray(report.machineDeductions)) {
      legacyMachineDetails.addRow([report.id, detail?.deduction_type_id ?? detail?.id ?? null, detail?.hours ?? null]);
    }
    // Participation details are report/line facts, never physical event facts.
    for (const line of Array.isArray(report.machineLines) ? report.machineLines : []) {
      for (const [kind, items, typeKey, valueKey] of [
        ['DEDUCTION', line.deductions_json ?? line.deductions, 'deduction_type_id', 'hours'],
        ['DEFECT', line.defects ?? line.defects_json, 'defect_type_id', 'quantity']
      ]) {
        for (const detail of parseJsonArray(items)) {
          lineDetails.addRow([report.id, line.id ?? null, line.machine_event_id ?? null,
            kind, detail?.[typeKey] ?? null, detail?.[valueKey] ?? null]);
        }
      }
    }
    for (const [kind, items, typeKey, valueKey] of [
      ['DEDUCTION', report.deductions, 'deduction_type_id', 'hours'],
      ['DEFECT', report.defects, 'defect_type_id', 'quantity']
    ]) {
      for (const detail of Array.isArray(items) ? items : []) {
        reportDetails.addRow([report.id, kind, detail?.[typeKey] ?? null, detail?.[valueKey] ?? null]);
      }
    }
  }

  const reportList = prepareCommonProcessExcelReports(reports);
  const dates = [...new Set(reportList.map(report => dateKey(report.work_date)).filter(Boolean))];
  const settingsByDate = await getSettingsMapsForDates(dates);
  for (const report of reportList) {
    const map = settingsByDate.get(dateKey(report.work_date)) || {};
    report.calculationSettings = map[String(report.process_code || '').toUpperCase()] || map.GLOBAL || {};
  }
  const grouped = groupReportsByProcessSheet(reportList);
  const allSheetNames = new Set([...TEMPLATE_SHEETS, ...grouped.keys()]);

  // Separate read-only reconciliation contract; never repurpose _KTC_SYNC.
  const identitySheet = workbook.addWorksheet('_KTC_RECONCILE_V1');
  identitySheet.state = 'veryHidden';
  identitySheet.addRow(['sheet', 'excel_row', 'report_id', 'worker_id', 'process_id', 'machine_line_id', 'machine_event_id']);
  // Independent physical machine event metadata; values are populated separately.
  const machineEventSheet = workbook.addWorksheet('_KTC_MACHINE_EVENTS_V1');
  machineEventSheet.state = 'veryHidden';
  machineEventSheet.addRow(['machine_event_id', 'machine_hours', 'machine_deduction_hours', 'machine_net_hours']);
  // Use the same canonical event identity as the existing row metadata.
  // Historical rows without a linked event have no event metadata entry.
  const physicalEventsById = new Map();
  for (const report of reportList) {
    const eventId = report._gcMachineEventId;
    if (eventId == null || !Number.isSafeInteger(Number(eventId)) || Number(eventId) <= 0) continue;
    // Raw event duration, not the per-row deduplicated aggregate or worker hours.
    const rawHours = report._gcPhysicalHours;
    const machineHours = rawHours == null || String(rawHours).trim() === ''
      || !Number.isFinite(Number(rawHours)) ? null : Math.max(0, Number(rawHours));
    // Already normalized event-level deduction; preserve unknown and zero.
    const machineDeductionHours = report._gcPhysicalDeductionHours ?? null;
    const machineNetHours = calculateGiaCongMachineNetHours(machineHours, machineDeductionHours);
    const eventKey = Number(eventId);
    const previous = physicalEventsById.get(eventKey);
    if (previous) {
      if (previous.machineHours !== machineHours
          || previous.machineDeductionHours !== machineDeductionHours) {
        throw new Error(`Conflicting physical machine metadata for event ${eventKey}: hours ${previous.machineHours} vs ${machineHours}, deductions ${previous.machineDeductionHours} vs ${machineDeductionHours}`);
      }
      continue;
    }
    physicalEventsById.set(eventKey, { machineHours, machineDeductionHours });
    machineEventSheet.addRow([eventKey, machineHours, machineDeductionHours, machineNetHours]);
  }
  // Explicit batch source: undefined means not loaded, [] means loaded with no defects.
  // Omit the worksheet when unavailable; never fabricate an empty physical dataset.
  const eventDefects = options.physicalEventDefects;
  if (eventDefects !== undefined) {
    if (!Array.isArray(eventDefects)) throw new TypeError('physicalEventDefects must be an array');
    const eventDefectSheet = workbook.addWorksheet('_KTC_EVENT_DEFECTS_V1');
    eventDefectSheet.state = 'veryHidden';
    eventDefectSheet.addRow(['machine_event_id', 'defect_type_id', 'responsible_worker_id', 'quantity']);
    // Iterate the independent source once, not the participant rows. Preserve source duplicates for later reconciliation.
    for (const detail of eventDefects) {
      if (!detail || !physicalEventsById.has(Number(detail.machine_event_id))) {
        throw new Error('Physical event defect has no linked exported event');
      }
      eventDefectSheet.addRow([detail.machine_event_id, detail.defect_type_id ?? null,
        detail.responsible_worker_id ?? null, detail.quantity ?? null]);
    }
  }
  for (const name of allSheetNames) {
    populateWorksheet(workbook, name, grouped.get(name) || [], yearMonth, identitySheet);
  }

  // Linked events are already deduplicated by report preparation.
  const physicalRows = reportList.filter(report =>
    Object.prototype.hasOwnProperty.call(report, '_gcAggregatePhysicalHours'));
  // Read legacy machine lines before expansion discards their original fields.
  const legacyHours = [];
  const seenReportIds = new Set();
  for (const report of reports || []) {
    const id = Number(report.id);
    if (Number.isSafeInteger(id) && id > 0) {
      if (seenReportIds.has(id)) continue;
      seenReportIds.add(id);
    }
    if (String(report.process_code || '').trim().toUpperCase() !== 'GC'
        && normalizeLabel(report.process_name || '') !== normalizeLabel('Gia công')) continue;
    const lines = Array.isArray(report.machineLines) ? report.machineLines : [];
    for (const line of lines) {
      if (Number(line.machine_event_id)) continue;
      // Persisted legacy machine duration, never report/worker participation totals.
      legacyHours.push(line.machine_time_hours);
    }
    if (!lines.length && String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE') {
      legacyHours.push(null); // No verified physical duration.
    }
  }
  if (physicalRows.length || legacyHours.length) {
    const sheet = workbook.getWorksheet('GC - Giờ máy vật lý')
      || workbook.addWorksheet('GC - Giờ máy vật lý');
    sheet.addRow(['Giờ máy vật lý (event và legacy)', 'Giờ']);
    const total = [...physicalRows.map(report => report._gcAggregatePhysicalHours), ...legacyHours]
      .reduce((sum, hours) => {
        if (sum === null || hours == null || String(hours).trim() === ''
            || !Number.isFinite(Number(hours))) return null;
        return sum + Math.max(0, Number(hours));
      }, 0);
    sheet.addRow(['Tổng giờ máy trước khấu trừ', total]);
    if (total === null) sheet.addRow(['Có dữ liệu chưa xác định giờ máy']);
  }

  workbook.calculation = { fullCalcOnLoad: true, forceFullCalc: true, calcMode: 'auto' };
  return saveCommonProcessMonthlyWorkbook(workbook, yearMonth, templatePath, reportList.length, options.persistence || {});
}

module.exports = {
  buildCommonProcessMonthlyWorkbook,
  __test: { clearSheetData, expandGiaCongMachineLines }
};
