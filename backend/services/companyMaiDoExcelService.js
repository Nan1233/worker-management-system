const ExcelJS = require('exceljs');
const path = require('node:path');
const fs = require('node:fs/promises');
const db = require('../config/db');
const { loadProcessMonthReports, normalizeYearMonth } = require('./processExcelExportService');
const { buildCompanyWorkbook } = require('./companyExcelExportService');
const { assertReportVolume } = require('./excelExportGuards');
const { buildMachineExcelRows } = require('./machineLineExcelRows');
const { removeQuietly, cleanupOldExports } = require('./exportFileMaintenance');
const { trainingFactor } = require('../utils/trainingPercent');

const TEMPLATE_PATH = path.join(__dirname, '../templates/bao-cao-mai-do-export.xlsx');
const PROCESS_CODES = new Set(['MAI', 'DO']);

const query = (sql, params = []) => new Promise((resolve, reject) => {
  db.query(sql, params, (error, rows) => (error ? reject(error) : resolve(rows)));
});

const normalizeText = (value) => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd')
  .replace(/Đ/g, 'D')
  .toUpperCase()
  .replace(/[^A-Z0-9]+/g, ' ')
  .trim();

const toNumber = (value) => {
  const numberValue = Number(String(value ?? 0).replace(/,/g, '').trim());
  return Number.isFinite(numberValue) ? numberValue : 0;
};

const { parseExtraData, calculateMaiDoTarget, asNumber } = require('../../shared/productionMetricPrimitives.cjs');
const readExtraData = (report) => parseExtraData(report?.extra_data);

const extraDataValue = (report, key) => {
  const value = readExtraData(report)[key];
  return value == null ? '' : String(value).trim();
};

const { normalizeDateKey } = require('../../shared/excelDateKey.cjs');

const toExcelDate = (dateKey) => {
  const [year, month, day] = String(dateKey).split('-').map(Number);
  return new Date(year, month - 1, day);
};

const getDaysInMonth = (yearMonth) => {
  const [year, month] = String(yearMonth).split('-').map(Number);
  return new Date(year, month, 0).getDate();
};

const shiftToCompanyValue = (value) => {
  const normalized = normalizeText(value);
  if (normalized.includes('3') || normalized === 'C') return 'C';
  if (normalized.includes('2') || normalized === 'B') return 'B';
  return 'A';
};

const safeName = (value, fallback) => String(value || fallback)
  .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
  .replace(/\s+/g, ' ')
  .trim() || fallback;

const detailKey = (item, kind) => normalizeText([
  item?.[`${kind}_code`],
  item?.[`${kind}_name`],
  item?.code,
  item?.name
].filter(Boolean).join(' '));

const sumDetail = (items, predicate, valueKey) => (items || [])
  .filter((item) => predicate(detailKey(item, valueKey === 'hours' ? 'deduction' : 'defect')))
  .reduce((sum, item) => sum + toNumber(item[valueKey]), 0);

const containsAny = (text, aliases) => aliases.some((alias) => text.includes(alias));

const DEDUCTION_ALIASES = Object.freeze({
  THIEU_SP: ['THIEU SP', 'THIEU SAN LUONG'],
  BAT_MAY: ['BAT MAY', 'XET MAY', 'DAU GIO'],
  CHUYEN_MA: ['CHUYEN MA'],
  CHINH_MAY: ['CHINH MAY'],
  CHO_CHINH_MAY: ['CHO CHINH MAY'],
  MAI_DA: ['MAI DA'],
  BAO_DUONG: ['BAO DUONG'],
  KHONG_KH: ['KHONG CO KHSX', 'KO CO KHSX', 'DUNG MAY KO HT', 'DUNG MAY KHONG HT'],
  CHO_HANG: ['CHO HANG', 'HET HANG'],
  MAT_KHI: ['MAT KHI', 'KHI YEU'],
  NGHI_GIAI_LAO: ['NGHI GIAI LAO'],
  GIAO_CA: ['GIAO CA'],
  HO_TRO: ['HO TRO'],
  FIVE_S: ['5S', 'LAY BUI', 'DO BUI', 'XI BUI'],
  HOC_VIEC: ['HOC VIEC', 'DAO TAO'],
  THOI_BUI: ['THOI BUI'],
  DI_DO: ['DI DO', 'DO KIEM SOAT'],
  DI_MUON: ['DI MUON', 'VE SOM'],
  TAT_HUT_BUI: ['TAT MAY HUT BUI'],
  MAT_DIEN: ['MAT DIEN'],
  LUU_DL: ['LUU DL', 'LUU DU LIEU'],
  KS_DF: ['KS DF', 'KIEM SOAT DF'],
  RAI_HANG: ['RAI HANG', 'CV KHAC', 'CONG VIEC KHAC'],
  KIEM_KHO: ['KIEM KHO'],
  KHAC: ['KHAC', 'DAY HANG XUAT']
});

const DEFECT_ALIASES = Object.freeze({
  KQD: ['KQD', 'DAO CS'],
  XO_CS: ['XO CS', 'XO CAO SU'],
  PPCM: ['PPCM', 'PP MAT DIEN'],
  HANG_ROI: ['HANG ROI'],
  K_COLET: ['K COLET', 'KHONG COLET'],
  CSH: ['CSH', 'THIEU LAN CS'],
  LOI_CAO_SU: ['LOI CAO SU'],
  LON: ['LON'],
  NHO: ['NHO'],
  FURE_CAO_SU: ['FURE CAO SU'],
  FURE_TRUC: ['FURE TRUC'],
  LAN_HANG: ['LAN HANG'],
  TRUC_CONG: ['TRUC CONG'],
  LECH_DIEM: ['LECH DIEM'],
  LOI_TRUC: ['LOI TRUC'],
  CHUA_MAI: ['CHUA MAI'],
  MAI_2_LAN: ['MAI 2 LAN'],
  HO_VAI: ['HO VAI']
});

const sumByAliases = (items, aliases, valueKey) => sumDetail(
  items,
  (text) => containsAny(text, aliases),
  valueKey
);

const setInputCell = (row, columnNumber, value) => {
  const cell = row.getCell(columnNumber);
  cell.value = value === 0 ? 0 : (value || null);
};

const clearInputColumns = (sheet, rowNumbers, columns) => {
  rowNumbers.forEach((rowNumber) => {
    const row = sheet.getRow(rowNumber);
    columns.forEach((columnNumber) => {
      row.getCell(columnNumber).value = null;
    });
  });
};

const discoverHeaderRows = (sheet, minimumRow) => {
  const rows = [];
  for (let rowNumber = minimumRow; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const value = sheet.getRow(rowNumber).getCell(1).value;
    const text = typeof value === 'object' && value !== null
      ? String(value.result ?? value.text ?? '')
      : String(value ?? '');
    if (normalizeText(text) === 'STT') rows.push(rowNumber);
  }
  return rows;
};

const groupByDay = (reports, yearMonth) => {
  const grouped = new Map();
  reports.forEach((report) => {
    const dateKey = normalizeDateKey(report.work_date);
    if (!dateKey.startsWith(`${yearMonth}-`)) return;
    const day = Number(dateKey.slice(8, 10));
    if (!grouped.has(day)) grouped.set(day, []);
    grouped.get(day).push(report);
  });
  grouped.forEach((rows) => rows.sort((a, b) => {
    const timeA = String(a.approved_at || a.created_at || a.entry_date || a.work_date || '');
    const timeB = String(b.approved_at || b.created_at || b.entry_date || b.work_date || '');
    return timeA.localeCompare(timeB)
      || String(a.worker_code || '').localeCompare(String(b.worker_code || ''), undefined, { numeric: true })
      || String(a.machine_no || '').localeCompare(String(b.machine_no || ''), undefined, { numeric: true })
      || Number(a.id) - Number(b.id);
  }));
  return grouped;
};

async function attachMachineLineDefects(reports) {
  const lines = (reports || []).flatMap((report) => Array.isArray(report.machineLines) ? report.machineLines : []);
  const lineIds = lines.map((line) => Number(line.id)).filter((id) => Number.isInteger(id) && id > 0);
  if (!lineIds.length) return;
  const byLine = new Map();
  for (let i = 0; i < lineIds.length; i += 400) {
    const ids = lineIds.slice(i, i + 400);
    const rows = await query(
      `SELECT md.machine_line_id, md.defect_type_id, md.defect_code, md.defect_name, md.quantity
         FROM production_report_machine_lines ml
         INNER JOIN production_report_machine_defects md ON md.machine_line_id=ml.id
        WHERE ml.id IN (${ids.map(() => '?').join(',')}) AND md.quantity > 0
        ORDER BY md.machine_line_id, md.id`,
      ids
    );
    for (const row of rows) {
      const key = Number(row.machine_line_id);
      if (!byLine.has(key)) byLine.set(key, []);
      byLine.get(key).push({ defect_type_id: row.defect_type_id, defect_code: row.defect_code, defect_name: row.defect_name, quantity: row.quantity });
    }
  }
  for (const line of lines) {
    const persisted = byLine.get(Number(line.id));
    if (persisted?.length) line.defects = persisted;
  }
}

function labelMaiLegacySummary(workbook) {
  const message = 'Bảng mẫu cũ: có thể tổng hợp chung KH máy và KH công nhân. Không dùng tỷ lệ tổng hợp này làm KPI riêng. Xem Tổng hợp KH máy Mài và Tổng hợp KH CN Mài để đối chiếu từng loại KH.';
  for (const name of ['TT Mài', 'TG-KH-TT(MÀI)']) {
    const sheet = workbook.getWorksheet(name);
    if (!sheet) continue;
    const cell = sheet.getCell('A1');
    cell.note = message;
  }
}

// The legacy sheet cannot express two different plan bases in one KPI.
function guardMaiMixedBasis(workbook, reports) {
  const modes = new Set(reports.map(report =>
    String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE' ? 'MACHINE' : 'WORKER'));
  if (modes.size < 2) return;
  for (const name of ['TT Mài', 'TG-KH-TT(MÀI)']) {
    const sheet = workbook.getWorksheet(name);
    if (!sheet) continue;
    sheet.eachRow({ includeEmpty: false }, (row, index) => {
      if (name === 'TT Mài' && index >= 343) return;
      row.eachCell({ includeEmpty: false }, cell => {
        const formula = cell.formula;
        if (!formula) return;
        // Suppress only ambiguous hours/plan totals and dependent ratios.
        const column = cell.col;
        const ambiguous = name === 'TT Mài'
          ? [10, 33, 35, 37].includes(column)
          : /'TT Mài'!\$(?:J|AG)\$\d+/i.test(formula);
        if (!ambiguous) return;
        cell.value = { formula: 'IF(TRUE,"",'+formula.replace(/^\+/,'')+')', result: '' };
      });
    });
  }
}

function guardMaiDailySnapshot(workbook) {
  const sheet = workbook.getWorksheet('TG-KH-TT(MÀI)');
  if (!sheet) return;
  sheet.eachRow({ includeEmpty: false }, (row, index) => {
    if (index < 5) return;
    for (let col = 10; col <= row.cellCount; col += 5) {
      const hours = row.getCell(col);
      const match = /^\+?SUMIF\(([^,]+),([^,]+),('TT Mài'!\$J\$\d+:\$J\$\d+)\)$/i.exec(hours.formula || '');
      if (!match) continue;
      const [, keys, key, values] = match;
      const plans = values.replace(/\$J\$/g, '$AG$');
      const plan = row.getCell(col + 1);
      const output = row.getCell(col + 2);
      const outputs = values.replace(/\$J\$/g, '$AH$');
      // No matching report is not a zero-output report.
      for (const [cell, range] of [[hours, values], [plan, plans], [output, outputs]]) {
        cell.value = { formula: 'IF(OR('+key+'="",COUNTIF('+keys+','+key+')=0,COUNTIFS('+keys+','+key+','+range+',"")>0),"",SUMIF('+keys+','+key+','+range+'))', result: '' };
      }
      for (const [cell, denominator] of [[row.getCell(col - 1), hours], [row.getCell(col + 3), plan]]) {
        const numerator = row.getCell(col + 2).address;
        cell.value = { formula: 'IF(AND(ISNUMBER('+numerator+'),ISNUMBER('+denominator.address+'),'+denominator.address+'>0),'+numerator+'/'+denominator.address+',"")', result: '' };
      }
    }
  });
}

function guardMaiMonthlySnapshot(workbook, reports) {
  const sheet = workbook.getWorksheet('TG-KH-TT(MÀI)');
  if (!sheet) return;
  const mixed = new Set(reports.map(report => String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE' ? 'MACHINE' : 'WORKER')).size > 1;
  sheet.eachRow({ includeEmpty: false }, (row, index) => {
    if (index < 5) return;
    const daily = [];
    for (let col = 10; col <= row.cellCount; col += 5) {
      const formula = row.getCell(col + 1).formula || '';
      if (!formula.includes('$AG$')) continue;
      const presence = /COUNTIF\(([^,]+),([^,]+)\)=0/.exec(formula);
      if (!presence) continue;
      daily.push([row.getCell(col).address, row.getCell(col + 1).address, row.getCell(col + 2).address, 'COUNTIF('+presence[1]+','+presence[2]+')>0']);
      if (mixed) for (const c of [col - 1, col, col + 1, col + 3]) {
        const cell = row.getCell(c);
        if (cell.formula) cell.value = { formula: 'IF(TRUE,"",'+cell.formula.replace(/^\+/,'')+')', result: '' };
      }
    }
    if (!daily.length) return;
    for (const [column, offset] of [[5,0],[6,1],[7,2]]) {
      const cell = row.getCell(column);
      if (!cell.formula) continue;
      const refs = daily.map(d => d[offset]);
      const missing = daily.map(d => 'AND('+d[3]+',NOT(ISNUMBER('+d[offset]+')))').join(',');
      cell.value = { formula: mixed && offset < 2 ? 'IF(TRUE,"",0)' : 'IF(OR(COUNT('+refs.join(',')+')=0,'+missing+'),"",SUM('+refs.join(',')+'))', result: '' };
    }
    for (const [column, denominator] of [[4,'E'],[8,'F']]) {
      const cell = row.getCell(column);
      if (!cell.formula) continue;
      const den = denominator+index, num = 'G'+index;
      cell.value = { formula: 'IF(AND(ISNUMBER('+num+'),ISNUMBER('+den+'),'+den+'>0),'+num+'/'+den+',"")', result: '' };
    }
  });
}

function guardMaiLinkedSummary(workbook) {
  const sheet = workbook.getWorksheet('TG-KH-TT(MÀI)');
  if (!sheet) return;
  sheet.eachRow({ includeEmpty: false }, row => row.eachCell({ includeEmpty: false }, cell => {
    const formula = cell.formula;
    if (!formula) return;
    const match = /^\+?SUMIF\(('TT Mài'!\$AF\$\d+:\$AF\$\d+),([^,]+),('TT Mài'!\$(?:J|AG|AH)\$\d+:\$(?:J|AG|AH)\$\d+)\)$/i.exec(formula);
    if (!match) return;
    const [, keys, key, values] = match;
    cell.value = { formula: 'IF(OR('+key+'="",COUNTIF('+keys+','+key+')=0,COUNTIFS('+keys+','+key+','+values+',"" )>0),"",'+formula.replace(/^\+/,'')+')', result: '' };
  }));
}

function guardMaiSummaryFormulas(sheet) {
  sheet.eachRow({ includeEmpty: false }, (row, index) => {
    if (index >= 343) return;
    for (const column of [10, 33, 34, 35, 37]) {
      const cell = row.getCell(column);
      const formula = cell.formula;
      if (!formula) continue;
      const match = /^\+?SUMIF\((\$AF\$344:\$AF\$5023),(AF\d+),(\$[A-Z]+\$344:\$[A-Z]+\$5023)\)$/i.exec(formula);
      if (match) {
        const [, keys, key, values] = match;
        cell.value = { formula: 'IF(OR('+key+'="",COUNTIF('+keys+','+key+')=0,COUNTIFS('+keys+','+key+','+values+',"")>0),"",'+formula.replace(/^\+/,'')+')', result: '' };
      } else if (/^\+?AH\d+\/(?:AG|J)\d+$/i.test(formula)) {
        const [numerator, denominator] = formula.replace(/^\+/,'').split('/');
        cell.value = { formula: 'IF(AND(ISNUMBER('+numerator+'),ISNUMBER('+denominator+'),'+denominator+'>0),'+numerator+'/'+denominator+',"")', result: '' };
      }
    }
  });
}

const fillMaiSheet = (sheet, reports, yearMonth) => {
  const headerRows = discoverHeaderRows(sheet, 300).filter((row) => row >= 343).slice(0, 31);
  if (headerRows.length < 28) throw new Error('File mẫu Mài không có đủ vùng nhập theo ngày');
  const grouped = groupByDay(buildMachineExcelRows(reports), yearMonth);
  const inputColumns = [2, 4, 5, 6, 8, 9, 12, ...Array.from({ length: 19 }, (_, index) => 13 + index), 32, 34, ...Array.from({ length: 14 }, (_, index) => 40 + index)];

  headerRows.forEach((headerRow, dayIndex) => {
    const day = dayIndex + 1;
    const nextHeader = headerRows[dayIndex + 1];
    const dataStart = headerRow + 1;
    const dataEnd = nextHeader ? nextHeader - 2 : Math.min(sheet.rowCount, dataStart + 149);
    const rowNumbers = Array.from({ length: Math.max(0, dataEnd - dataStart + 1) }, (_, index) => dataStart + index);
    clearInputColumns(sheet, rowNumbers, inputColumns);
    for (const rowNumber of rowNumbers) {
      const cell = sheet.getRow(rowNumber).getCell(5);
      if (typeof cell.note === 'string' && cell.note.startsWith('KH máy: ')) cell.note = undefined;
    }

    const dateRow = sheet.getRow(headerRow - 1);
    const validDay = day <= getDaysInMonth(yearMonth);
    dateRow.getCell(1).value = validDay
      ? toExcelDate(`${yearMonth}-${String(day).padStart(2, '0')}`)
      : null;
    dateRow.getCell(1).numFmt = 'dd/mm/yyyy';

    const dayReports = validDay ? (grouped.get(day) || []) : [];
    if (dayReports.length > rowNumbers.length) {
      throw new Error(`Sheet ${sheet.name} ngày ${day} cần ${dayReports.length} dòng máy-người, vượt sức chứa ${rowNumbers.length} dòng`);
    }
    dayReports.forEach((report, index) => {
      const row = sheet.getRow(rowNumbers[index]);
      const snapshot = report.training_percent_snapshot;
      const percent = snapshot == null || String(snapshot).trim() === '' ? null : Number(snapshot);
      const trainingFactorValue = percent !== null && Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent / 100 : null;
      const actualOutput = String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE' && !report.machineLines?.length ? null : asNumber(report.actual_output);
      const totalNg = toNumber(report.tt_ng);

      setInputCell(row, 2, report.worker_code);
      setInputCell(row, 4, shiftToCompanyValue(report.shift));
      setInputCell(row, 5, report.machine_no);
      // TT Mài cột F là Giây mài; lấy từ snapshot định mức của machine line.
      const machineLine = Array.isArray(report.machineLines) ? report.machineLines[0] : null;
      setInputCell(row, 6, toNumber(machineLine?.standard_time_seconds ?? report.standard_time_seconds));
      setInputCell(row, 8, trainingFactorValue);
      setInputCell(row, 9, toNumber(report.total_time));
      if (String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE') {
        const capacity = report.maximum_output;
        const run = report.actual_time_hours;
        row.getCell(5).note = 'KH máy: ' + (capacity == null ? 'Chưa xác định' : String(capacity))
          + '\nGiờ chạy máy: ' + (run == null ? 'Chưa xác định' : String(run))
          + (report.runHoursStatus === 'MISSING_RUN_HOURS' ? '\nMISSING_RUN_HOURS' : '');
        const worker = report.excelWorkerSnapshot;
        if (worker) {
          const savedTraining = asNumber(worker.training_percent_snapshot);
          const hours = asNumber(worker.actual_time);
          const target = calculateMaiDoTarget({ hours, hourlyStandard: asNumber(worker.standard_output),
            factor: savedTraining === null || savedTraining < 0 || savedTraining > 100 ? null : savedTraining / 100,
            output: asNumber(worker.actual_output) });
          row.getCell(5).note += '\nGiờ thực tế công nhân: ' + (hours == null || hours < 0 ? 'Chưa xác định' : String(hours))
            + '\nKH công nhân (toàn báo cáo): ' + (target.plannedOutput == null ? 'Chưa xác định' : String(target.plannedOutput));
        }
      }

      const deductions = report.deductions || [];
      setInputCell(row, 12, sumByAliases(deductions, DEDUCTION_ALIASES.THIEU_SP, 'hours'));
      setInputCell(row, 13, sumByAliases(deductions, DEDUCTION_ALIASES.BAT_MAY, 'hours'));
      setInputCell(row, 14, sumByAliases(deductions, DEDUCTION_ALIASES.CHUYEN_MA, 'hours'));
      setInputCell(row, 15, sumByAliases(deductions, DEDUCTION_ALIASES.CHINH_MAY, 'hours'));
      setInputCell(row, 16, sumByAliases(deductions, DEDUCTION_ALIASES.CHO_CHINH_MAY, 'hours'));
      setInputCell(row, 17, sumByAliases(deductions, DEDUCTION_ALIASES.MAI_DA, 'hours'));
      setInputCell(row, 18, sumByAliases(deductions, DEDUCTION_ALIASES.BAO_DUONG, 'hours'));
      setInputCell(row, 19, sumByAliases(deductions, DEDUCTION_ALIASES.KHONG_KH, 'hours'));
      setInputCell(row, 20, sumByAliases(deductions, DEDUCTION_ALIASES.CHO_HANG, 'hours'));
      setInputCell(row, 21, sumByAliases(deductions, DEDUCTION_ALIASES.MAT_KHI, 'hours'));
      setInputCell(row, 22, sumByAliases(deductions, DEDUCTION_ALIASES.NGHI_GIAI_LAO, 'hours'));
      setInputCell(row, 23, sumByAliases(deductions, DEDUCTION_ALIASES.GIAO_CA, 'hours'));
      setInputCell(row, 24, sumByAliases(deductions, DEDUCTION_ALIASES.HO_TRO, 'hours'));
      setInputCell(row, 25, sumByAliases(deductions, DEDUCTION_ALIASES.FIVE_S, 'hours'));
      setInputCell(row, 26, sumByAliases(deductions, DEDUCTION_ALIASES.HOC_VIEC, 'hours'));
      setInputCell(row, 27, sumByAliases(deductions, DEDUCTION_ALIASES.THOI_BUI, 'hours'));
      setInputCell(row, 28, sumByAliases(deductions, DEDUCTION_ALIASES.DI_DO, 'hours'));
      setInputCell(row, 29, sumByAliases(deductions, DEDUCTION_ALIASES.DI_MUON, 'hours'));
      setInputCell(row, 30, sumByAliases(deductions, DEDUCTION_ALIASES.TAT_HUT_BUI, 'hours'));
      setInputCell(row, 31, sumByAliases(deductions, DEDUCTION_ALIASES.MAT_DIEN, 'hours'));

      setInputCell(row, 32, report.product_name);
      setInputCell(row, 34, actualOutput);
      // Machine rows use saved physical snapshots, never worker target formulas.
      if (String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE') {
        const run = machineLine ? asNumber(report.actual_time_hours) : null;
        const capacity = machineLine ? asNumber(report.maximum_output) : null;
        row.getCell(10).value = run !== null && run >= 0 ? run : null;
        row.getCell(33).value = capacity !== null && capacity >= 0 ? capacity : null;
        row.getCell(35).value = capacity > 0 && actualOutput !== null && actualOutput >= 0 ? actualOutput / capacity : null;
        row.getCell(37).value = run > 0 && actualOutput !== null && actualOutput >= 0 ? actualOutput / run : null;
      } else {
        const hours = asNumber(report.actual_time);
        const target = calculateMaiDoTarget({ hours, hourlyStandard: asNumber(report.standard_output), factor: trainingFactorValue, output: actualOutput });
        row.getCell(10).value = hours !== null && hours >= 0 ? hours : null;
        row.getCell(33).value = target.plannedOutput;
        row.getCell(35).value = target.achievement;
        row.getCell(37).value = hours > 0 && actualOutput !== null && actualOutput >= 0 ? actualOutput / hours : null;
      }

      const defects = report.defects || [];
      setInputCell(row, 40, sumByAliases(defects, DEFECT_ALIASES.KQD, 'quantity'));
      setInputCell(row, 41, sumByAliases(defects, DEFECT_ALIASES.XO_CS, 'quantity'));
      setInputCell(row, 42, sumByAliases(defects, DEFECT_ALIASES.PPCM, 'quantity'));
      setInputCell(row, 43, sumByAliases(defects, DEFECT_ALIASES.HANG_ROI, 'quantity'));
      setInputCell(row, 44, sumByAliases(defects, DEFECT_ALIASES.K_COLET, 'quantity'));
      setInputCell(row, 45, sumByAliases(defects, DEFECT_ALIASES.CSH, 'quantity'));
      setInputCell(row, 46, sumByAliases(defects, DEFECT_ALIASES.LOI_CAO_SU, 'quantity'));
    });
  });
};

const fillDoSheet = (sheet, reports, yearMonth) => {
  const headerRows = discoverHeaderRows(sheet, 200).filter((row) => row >= 207).slice(0, 31);
  if (headerRows.length < 28) throw new Error('File mẫu Đo không có đủ vùng nhập theo ngày');
  const grouped = groupByDay(buildMachineExcelRows(reports), yearMonth);
  const inputColumns = [2, 4, 5, 6, 7, 8, 11, ...Array.from({ length: 16 }, (_, index) => 12 + index), 28, 30, ...Array.from({ length: 15 }, (_, index) => 37 + index)];

  headerRows.forEach((headerRow, dayIndex) => {
    const day = dayIndex + 1;
    const nextHeader = headerRows[dayIndex + 1];
    const dataStart = headerRow + 1;
    const dataEnd = nextHeader ? nextHeader - 2 : Math.min(sheet.rowCount, dataStart + 159);
    const rowNumbers = Array.from({ length: Math.max(0, dataEnd - dataStart + 1) }, (_, index) => dataStart + index);
    clearInputColumns(sheet, rowNumbers, inputColumns);

    const dateRow = sheet.getRow(headerRow - 1);
    const validDay = day <= getDaysInMonth(yearMonth);
    dateRow.getCell(1).value = validDay
      ? toExcelDate(`${yearMonth}-${String(day).padStart(2, '0')}`)
      : null;
    dateRow.getCell(1).numFmt = 'dd/mm/yyyy';

    const dayReports = validDay ? (grouped.get(day) || []) : [];
    if (dayReports.length > rowNumbers.length) {
      throw new Error(`Sheet ${sheet.name} ngày ${day} cần ${dayReports.length} dòng máy-người, vượt sức chứa ${rowNumbers.length} dòng`);
    }
    dayReports.forEach((report, index) => {
      const row = sheet.getRow(rowNumbers[index]);
      const trainingFactorValue = trainingFactor(report.training_percent_snapshot ?? report.training_percent);
      const actualTime = toNumber(report.actual_time);
      const standardRate = toNumber(report.standard_output);
      const plannedOutput = actualTime * trainingFactorValue * standardRate;
      const actualOutput = toNumber(report.actual_output);
      const totalNg = toNumber(report.tt_ng);

      setInputCell(row, 2, report.worker_code);
      setInputCell(row, 4, shiftToCompanyValue(report.shift));
      setInputCell(row, 5, report.machine_no);
      // TT Đo cột F lưu máy mài liên quan; giá trị nằm trong extra_data để không cần đổi schema DB.
      setInputCell(row, 6, extraDataValue(report, 'grinding_machine_no'));
      setInputCell(row, 7, trainingFactorValue);
      setInputCell(row, 8, toNumber(report.total_time));

      const deductions = report.deductions || [];
      setInputCell(row, 11, sumByAliases(deductions, DEDUCTION_ALIASES.THIEU_SP, 'hours'));
      setInputCell(row, 12, sumByAliases(deductions, DEDUCTION_ALIASES.CHINH_MAY, 'hours'));
      setInputCell(row, 13, sumByAliases(deductions, DEDUCTION_ALIASES.MAT_DIEN, 'hours'));
      setInputCell(row, 14, sumByAliases(deductions, DEDUCTION_ALIASES.KHONG_KH, 'hours'));
      setInputCell(row, 15, sumByAliases(deductions, DEDUCTION_ALIASES.CHO_CHINH_MAY, 'hours'));
      setInputCell(row, 16, sumByAliases(deductions, DEDUCTION_ALIASES.NGHI_GIAI_LAO, 'hours'));
      setInputCell(row, 17, sumByAliases(deductions, DEDUCTION_ALIASES.GIAO_CA, 'hours'));
      setInputCell(row, 18, sumByAliases(deductions, DEDUCTION_ALIASES.HO_TRO, 'hours'));
      setInputCell(row, 19, sumByAliases(deductions, DEDUCTION_ALIASES.FIVE_S, 'hours'));
      setInputCell(row, 20, sumByAliases(deductions, DEDUCTION_ALIASES.RAI_HANG, 'hours'));
      setInputCell(row, 21, sumByAliases(deductions, DEDUCTION_ALIASES.LUU_DL, 'hours'));
      setInputCell(row, 22, sumByAliases(deductions, DEDUCTION_ALIASES.KS_DF, 'hours'));
      setInputCell(row, 23, sumByAliases(deductions, DEDUCTION_ALIASES.THOI_BUI, 'hours'));
      setInputCell(row, 24, sumByAliases(deductions, DEDUCTION_ALIASES.KHAC, 'hours'));
      setInputCell(row, 25, sumByAliases(deductions, DEDUCTION_ALIASES.DI_MUON, 'hours'));
      setInputCell(row, 26, sumByAliases(deductions, DEDUCTION_ALIASES.KIEM_KHO, 'hours'));
      setInputCell(row, 27, sumByAliases(deductions, DEDUCTION_ALIASES.HOC_VIEC, 'hours'));

      setInputCell(row, 28, report.product_name);
      setInputCell(row, 30, actualOutput);

      const defects = report.defects || [];
      setInputCell(row, 37, sumByAliases(defects, DEFECT_ALIASES.LON, 'quantity'));
      setInputCell(row, 38, sumByAliases(defects, DEFECT_ALIASES.NHO, 'quantity'));
      setInputCell(row, 39, sumByAliases(defects, DEFECT_ALIASES.FURE_CAO_SU, 'quantity'));
      setInputCell(row, 40, sumByAliases(defects, DEFECT_ALIASES.FURE_TRUC, 'quantity'));
      setInputCell(row, 41, sumByAliases(defects, DEFECT_ALIASES.LAN_HANG, 'quantity'));
      setInputCell(row, 42, sumByAliases(defects, DEFECT_ALIASES.TRUC_CONG, 'quantity'));
      setInputCell(row, 43, sumByAliases(defects, DEFECT_ALIASES.LECH_DIEM, 'quantity'));
      setInputCell(row, 44, sumByAliases(defects, DEFECT_ALIASES.LOI_CAO_SU, 'quantity'));
      setInputCell(row, 45, sumByAliases(defects, DEFECT_ALIASES.KQD, 'quantity'));
      setInputCell(row, 46, sumByAliases(defects, DEFECT_ALIASES.LOI_TRUC, 'quantity'));
      setInputCell(row, 47, sumByAliases(defects, DEFECT_ALIASES.CHUA_MAI, 'quantity'));
      setInputCell(row, 48, sumByAliases(defects, DEFECT_ALIASES.MAI_2_LAN, 'quantity'));
      setInputCell(row, 49, sumByAliases(defects, DEFECT_ALIASES.HO_VAI, 'quantity'));
    });
  });
};


const sanitizeWorkbookForWrite = (workbook) => {
  workbook.eachSheet((sheet) => {
    sheet.eachRow({ includeEmpty: true }, (row) => {
      row.eachCell({ includeEmpty: true }, (cell) => {
        const value = cell.value;
        if (!value || typeof value !== 'object') return;

        if ((Object.prototype.hasOwnProperty.call(value, 'formula')
          || Object.prototype.hasOwnProperty.call(value, 'sharedFormula'))
          && value.result == null) {
          cell.value = { ...value, result: '' };
          return;
        }

        if (Array.isArray(value.richText)) {
          cell.value = {
            ...value,
            richText: value.richText.map((part) => ({
              ...part,
              text: part?.text == null ? '' : String(part.text)
            }))
          };
        }
      });
    });
  });
};

const resolveMaiDoProcesses = async () => {
  const rows = await query(
    `SELECT id, process_code, process_name
       FROM processes
      WHERE UPPER(process_code) IN ('MAI', 'DO')
      ORDER BY CASE UPPER(process_code) WHEN 'MAI' THEN 1 ELSE 2 END, id`
  );
  return rows.filter((row) => PROCESS_CODES.has(String(row.process_code || '').toUpperCase()));
};

async function buildMaiDoCompanyWorkbook(value) {
  const yearMonth = normalizeYearMonth(value);
  const processes = await resolveMaiDoProcesses();
  if (!processes.length) {
    const error = new Error('Không tìm thấy công đoạn Mài hoặc Đo');
    error.statusCode = 404;
    throw error;
  }

  await assertReportVolume({ yearMonth, processIds: processes.map((item) => Number(item.id)) });

  const loaded = await Promise.all(processes.map(async (process) => ({
    process,
    reports: await loadProcessMonthReports(yearMonth, process.id)
  })));
  const maiReports = loaded.find((item) => String(item.process.process_code).toUpperCase() === 'MAI')?.reports || [];
  const doReports = loaded.find((item) => String(item.process.process_code).toUpperCase() === 'DO')?.reports || [];
  if (!maiReports.length && !doReports.length) {
    const error = new Error('Công đoạn Mài - Đo không có báo cáo đã duyệt trong tháng');
    error.statusCode = 404;
    throw error;
  }

  await fs.access(TEMPLATE_PATH);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(TEMPLATE_PATH);
  // Resolve shared formulas before replacing any MAI data-row master cells.
  const sharedCells = [];
  workbook.eachSheet(sheet => sheet.eachRow({ includeEmpty: false }, row => {
    row.eachCell({ includeEmpty: false }, cell => {
      if (cell.value?.sharedFormula) {
        const formula = cell.formula;
        if (!formula) throw new Error('Không thể xác định công thức Excel: ' + sheet.name + '!' + cell.address);
        sharedCells.push({ cell, formula, result: cell.value.result ?? '' });
      }
    });
  }));
  for (const { cell, formula, result } of sharedCells) cell.value = { formula, result };
  const maiSheet = workbook.getWorksheet('TT Mài');
  const doSheet = workbook.getWorksheet('TT Đo');
  if (!maiSheet || !doSheet) throw new Error('File mẫu Mài - Đo thiếu sheet TT Mài hoặc TT Đo');

  await attachMachineLineDefects([...maiReports, ...doReports]);
  fillMaiSheet(maiSheet, maiReports, yearMonth);
  guardMaiSummaryFormulas(maiSheet);
  guardMaiDailySnapshot(workbook);
  guardMaiMonthlySnapshot(workbook, maiReports);
  guardMaiLinkedSummary(workbook);
  guardMaiMixedBasis(workbook, maiReports);
  labelMaiLegacySummary(workbook);
  // Worker targets are report-level snapshots, not machine/product allocations.
  const workerSheet = workbook.addWorksheet('KH công nhân Mài');
  workerSheet.addRow(['Ngày', 'Mã công nhân', 'Ca', 'ID báo cáo', 'Giờ thực tế', 'Định mức giờ', 'Tỷ lệ đào tạo', 'KH công nhân', 'TT', 'TT/KH']);
  for (const report of maiReports) {
    const hours = asNumber(report.actual_time);
    const rate = asNumber(report.standard_output);
    const training = asNumber(report.training_percent_snapshot);
    const factor = training !== null && training >= 0 && training <= 100 ? training / 100 : null;
    const output = asNumber(report.actual_output);
    const target = calculateMaiDoTarget({ hours, hourlyStandard: rate, factor, output });
    const row = workerSheet.addRow([normalizeDateKey(report.work_date), report.worker_code, report.shift, report.id,
      hours, rate, factor, target.plannedOutput, output,
      target.achievement]);
    row.getCell(7).numFmt = '0%';
    row.getCell(10).numFmt = '0.00%';
  }
  workerSheet.views = [{ state: 'frozen', ySplit: 1 }];
  const workerSummary = workbook.addWorksheet('Tổng hợp KH CN Mài');
  workerSummary.addRow(['Kỳ', 'Số báo cáo', 'KH công nhân', 'TT', 'TT/KH']);
  const groups = new Map();
  const accumulate = (key, plan, output) => {
    const group = groups.get(key) || { count: 0, plan: 0, output: 0 };
    group.count += 1;
    group.plan = group.plan === null || plan === null ? null : group.plan + plan;
    group.output = group.output === null || output === null || output < 0 ? null : group.output + output;
    groups.set(key, group);
  };
  workerSheet.eachRow((row, index) => {
    if (index === 1) return;
    const plan = asNumber(row.getCell(8).value);
    const output = asNumber(row.getCell(9).value);
    accumulate(String(row.getCell(1).value), plan, output);
    accumulate(yearMonth, plan, output);
  });
  for (const [key, group] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const row = workerSummary.addRow([key, group.count, group.plan, group.output,
      group.plan > 0 && group.output !== null ? group.output / group.plan : null]);
    row.getCell(5).numFmt = '0.00%';
  }
  workerSummary.views = [{ state: 'frozen', ySplit: 1 }];
  const machineSheet = workbook.addWorksheet('KH máy Mài');
  machineSheet.addRow(['Ngày', 'Máy', 'Mã sản phẩm', 'ID báo cáo', 'ID dòng máy', 'Giờ chạy máy', 'KH máy', 'TT', 'TT/KH', 'Trạng thái giờ chạy']);
  for (const report of buildMachineExcelRows(maiReports)) {
    if (String(report.operation_mode || '').trim().toUpperCase() !== 'MACHINE') continue;
    const hasLine = report.excelMachineLineId != null || (Array.isArray(report.machineLines) && report.machineLines.length > 0);
    const savedHours = hasLine ? asNumber(report.actual_time_hours) : null;
    const hours = savedHours !== null && savedHours >= 0 ? savedHours : null;
    const plan = hasLine ? asNumber(report.maximum_output) : null;
    const output = hasLine ? asNumber(report.actual_output) : null;
    const status = hours === null || hours < 0 ? 'MISSING_RUN_HOURS' : (report.runHoursStatus || '');
    const row = machineSheet.addRow([normalizeDateKey(report.work_date), report.machine_no, report.product_code || report.product_name,
      report.id, report.excelMachineLineId ?? null, hours, plan, output,
      plan > 0 && output !== null ? output / plan : null, status]);
    row.getCell(9).numFmt = '0.00%';
  }
  machineSheet.views = [{ state: 'frozen', ySplit: 1 }];
    const machineSummary = workbook.addWorksheet('Tổng hợp KH máy Mài');
    machineSummary.addRow(['Kỳ', 'Số dòng máy', 'Giờ chạy máy', 'KH máy', 'TT', 'TT/KH', 'Trạng thái giờ chạy']);
    const machineGroups = new Map();
    machineSheet.eachRow((row, index) => {
      if (index === 1) return;
      for (const key of [String(row.getCell(1).value), yearMonth]) {
        const group = machineGroups.get(key) || { count: 0, hours: 0, plan: 0, output: 0 };
        group.count++;
        for (const [field, column] of [['hours', 6], ['plan', 7], ['output', 8]]) {
          const value = asNumber(row.getCell(column).value);
          group[field] = group[field] === null || value === null || value < 0 ? null : group[field] + value;
        }
        machineGroups.set(key, group);
      }
    });
    for (const [key, group] of [...machineGroups].sort(([a], [b]) => a.localeCompare(b))) {
      const row = machineSummary.addRow([key, group.count, group.hours, group.plan, group.output,
        group.plan > 0 && group.output !== null ? group.output / group.plan : null,
        group.hours === null ? 'MISSING_RUN_HOURS' : '']);
      row.getCell(6).numFmt = '0.00%';
    }
    machineSummary.views = [{ state: 'frozen', ySplit: 1 }];
  fillDoSheet(doSheet, doReports, yearMonth);

  workbook.calcProperties.fullCalcOnLoad = true;
  workbook.calcProperties.forceFullCalc = true;
  workbook.calcProperties.calcMode = 'auto';

  const [year, month] = yearMonth.split('-');
  const root = process.env.EXCEL_PROCESS_TEMP_ROOT || path.join(process.cwd(), 'exports-process');
  const folder = path.join(root, year, safeName('Mài - Đo', 'Mai - Do'), month);
  await fs.mkdir(folder, { recursive: true });
  const fileName = `A+B MÀI - ĐO THÁNG ${month}-${year}.xlsx`;
  const filePath = path.join(folder, fileName);
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  sanitizeWorkbookForWrite(workbook);
  try {
    try {
      await workbook.xlsx.writeFile(temporaryPath);
    } catch (error) {
      const wrapped = new Error(`Không thể ghi file Mài - Đo: ${error?.message || error}`);
      wrapped.cause = error;
      throw wrapped;
    }
    await fs.rm(filePath, { force: true });
    await fs.rename(temporaryPath, filePath);
  } finally {
    await removeQuietly(temporaryPath);
  }
  const stat = await fs.stat(filePath);
  cleanupOldExports(path.dirname(filePath)).catch(() => undefined);

  return {
    path: filePath,
    fileName,
    processName: 'Mài - Đo',
    processCode: 'MAI_DO',
    reportCount: maiReports.length + doReports.length,
    fileSize: stat.size,
    yearMonth
  };
}

/**
 * Tạo cả hai workbook công ty trong một lần gọi.
 * Chạy tuần tự thay vì Promise.all để tránh hai workbook ExcelJS lớn
 * cùng chiếm bộ nhớ trên Render/desktop cấu hình thấp.
 *
 * - GIA_CONG: dùng service chung và template bao-cao-cat-long-export.xlsx
 * - MAI_DO: dùng logic chuyên biệt trong file này
 *
 * Hàm trả về kết quả từng file. Nếu một file lỗi, file còn lại vẫn được xử lý;
 * sau đó ném lỗi tổng hợp có thuộc tính partialResults để controller ghi log rõ ràng.
 */
async function buildBothCompanyWorkbooks(value) {
  const yearMonth = normalizeYearMonth(value);
  const files = [];
  const errors = [];

  const tasks = [
    {
      code: 'GIA_CONG',
      title: 'Gia công',
      run: () => buildCompanyWorkbook(yearMonth, 'GIA_CONG')
    },
    {
      code: 'MAI_DO',
      title: 'Mài - Đo',
      run: () => buildMaiDoCompanyWorkbook(yearMonth)
    }
  ];

  for (const task of tasks) {
    try {
      const result = await task.run();
      files.push({
        code: task.code,
        title: task.title,
        success: true,
        ...result
      });
    } catch (error) {
      errors.push({
        code: task.code,
        title: task.title,
        success: false,
        message: error?.message || String(error)
      });
    }
  }

  if (errors.length) {
    const error = new Error(
      `Không thể tạo đầy đủ file công ty: ${errors.map((item) => `${item.title}: ${item.message}`).join('; ')}`
    );
    error.statusCode = 500;
    error.partialResults = files;
    error.fileErrors = errors;
    throw error;
  }

  return {
    yearMonth,
    success: true,
    files
  };
}

module.exports = {
  buildMaiDoCompanyWorkbook,
  buildBothCompanyWorkbooks,
  resolveMaiDoProcesses
};
