const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const { calculateMaiDoTarget, asNumber } = require(typeof process.resourcesPath === 'string' && fs.existsSync(path.join(process.resourcesPath, 'shared', 'productionMetricPrimitives.cjs')) ? path.join(process.resourcesPath, 'shared', 'productionMetricPrimitives.cjs') : '../../shared/productionMetricPrimitives.cjs');

const GROUPS = Object.freeze({
  GIA_CONG: {
    code: 'GIA_CONG',
    title: 'Gia công',
    template: 'bao-cao-cat-long-export.xlsx',
    fileName: ({ month, year }) => `A+B GIA CÔNG THÁNG ${month}-${year}.xlsx`,
    // Các sheet khác chỉ được giữ để tra cứu/tính toán. Chỉ ghi dữ liệu vào Cắt lồng.
    sheets: [{ processCodes: ['GC'], sheetName: 'Cắt lồng', layout: 'GIA_CONG' }]
  },
  MAI_DO: {
    code: 'MAI_DO',
    title: 'Mài - Đo',
    template: 'bao-cao-mai-do-export.xlsx',
    fileName: ({ month, year }) => `A+B MÀI - ĐO THÁNG ${month}-${year}.xlsx`,
    sheets: [
      { processCodes: ['MAI'], sheetName: 'TT Mài', layout: 'MAI' },
      { processCodes: ['DO'], sheetName: 'TT Đo', layout: 'DO' }
    ]
  }
});

const LAYOUTS = Object.freeze({
  GIA_CONG: {
    headerSearchColumn: 31,
    headerPattern: /ngày\s*\/?\s*tháng/i,
    lastReportColumn: 54,
    fixed: {
      sequence: 1, workerCode: 2, workerName: 3, machine: 4, shift: 5,
      training: 6, totalTime: 7, actualTime: 8, changeCount: 9,
      deductionTotal: 10, product: 27, standardOutput: 28,
      actualOutput: 29, achievement: 30, workDate: 31,
      outputPerHour: 32, ok: 33, totalNg: 34, ngRate: 35
    },
    deductions: [11, 26],
    defects: [36, 53],
    deductionCodeColumns: {
      THIEU_SP: 11,
      BAT_MAY: 12,
      CHUYEN_MA: 13,
      CHINH_MAY: 14,
      CHO_CHINH_MAY: 15,
      MAT_DIEN: 16,
      MAT_KHI: 17,
      CHO_HANG: 18,
      BAO_DUONG: 19,
      NGHI_GIAI_LAO: 20,
      GIAO_CA: 21,
      HO_TRO: 22,
      GIAT_CAN_TUOT: 23,
      '5S': 24,
      HOC_VIEC: 25,
      DI_MUON_VE_SOM: 26
    },
    defectCodeColumns: {
      KQD: 36,
      VO_CAO_SU: 37,
      K_XUOC_CONG_GAY: 38,
      CAO_SU_XOAY: 39,
      CAT_KHONG_DUT: 40,
      BAVIA: 41,
      CSH: 42,
      PPCM: 43,
      KT_LON: 44,
      KT_NHO: 45,
      LCS: 46,
      CAT_LEM: 47,
      RACH_NVL: 48,
      CHAN_NGAN_DAI: 49,
      SOT_VIA: 50,
      FURE_TRUC: 51,
      LAN_CS: 52,
      BAVIA_CAT_HUT: 53,
      THIEU_CAO_SU: 54
    }
  },
  MAI: {
    blockStrategy: 'date-anchor',
    headerSearchColumn: 36,
    headerPattern: /ngày/i,
    blockStartOffset: 2,
    blockEndOffset: 1,
    lastReportColumn: 46,
    fixed: {
      sequence: 1, workerCode: 2, workerName: 3, shift: 4, machine: 5,
      grindingSeconds: 6, training: 8, actualTime: 9, totalTime: 10, deductionTotal: 11,
      product: 32, standardOutput: 33, actualOutput: 34,
      achievement: 35, workDate: 36, outputPerHour: 37,
      ok: 38, totalNg: 39
    },
    deductions: [12, 31],
    defects: [40, 46]
  },
  DO: {
    headerSearchColumn: 32,
    headerPattern: /ngày/i,
    lastReportColumn: 49,
    fixed: {
      sequence: 1, workerCode: 2, workerName: 3, shift: 4, machine: 5,
      relatedGrindingMachine: 6, training: 7, totalTime: 8, actualTime: 9, deductionTotal: 10,
      product: 28, standardOutput: 29, actualOutput: 30,
      achievement: 31, workDate: 32, outputPerHour: 33,
      ok: 34, totalNg: 35, ngRate: 36
    },
    deductions: [11, 27],
    defects: [37, 49]
  }
});

const safeText = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((x) => String(x?.text ?? '')).join('');
    if (value.text !== undefined) return String(value.text ?? '');
    if (value.result !== undefined) return String(value.result ?? '');
    if (value.formula !== undefined) return String(value.result ?? '');
  }
  return String(value);
};

const num = (value) => {
  const parsed = Number(safeText(value ?? 0).replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

function reportExtraValue(report, key) {
  const extra = report?.extra_data;
  if (!extra) return '';
  try {
    const parsed = typeof extra === 'string' ? JSON.parse(extra) : extra;
    const value = parsed && typeof parsed === 'object' ? parsed[key] : '';
    return value == null ? '' : String(value).trim();
  } catch (_) {
    return '';
  }
}

function reportGrindingSeconds(report) {
  const lines = getMachineLines(report);
  const lineValue = lines.find((line) => line?.standard_time_seconds != null)?.standard_time_seconds;
  const value = report?.standard_time_seconds ?? lineValue ?? reportExtraValue(report, 'standard_time_seconds');
  return value === '' || value == null ? null : num(value);
}

const normalizeCode = (value) => safeText(value)
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd')
  .replace(/Đ/g, 'D')
  .replace(/[^A-Za-z0-9]+/g, '_')
  .replace(/^_+|_+$/g, '')
  .toUpperCase();

const { normalizeDateKey: dateKey, toExcelDate } = require(typeof process.resourcesPath === 'string' && require('node:fs').existsSync(require('node:path').join(process.resourcesPath, 'shared', 'excelDateKey.cjs')) ? require('node:path').join(process.resourcesPath, 'shared', 'excelDateKey.cjs') : '../../shared/excelDateKey.cjs');

const isFormulaValue = (value) => Boolean(value && typeof value === 'object' &&
  (typeof value.formula === 'string' || typeof value.sharedFormula === 'string' ||
   (typeof value.ref === 'string' && value.shareType === 'array')));

const setCell = (row, column, value, format) => {
  if (!column) return;
  const cell = row.getCell(column);
  // Formula cells belong to the template. Let Excel calculate them rather
  // than replacing their formulas with static values from the exporter.
  if (isFormulaValue(cell.value)) return;
  cell.value = value;
  // Prefer the number format authored in the source template. The fallback
  // format is applied only to genuinely unformatted cells.
  if (format && (!cell.numFmt || cell.numFmt === 'General')) cell.numFmt = format;
};

const uniqueBy = (items, keyFn) => {
  const result = [];
  const seen = new Set();
  for (const item of items || []) {
    const key = keyFn(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
};

function getMergedCellValue(cell) {
  try {
    if (cell?.isMerged && cell.master && cell.master !== cell) {
      return cell.master.value ?? '';
    }
    return cell?.value ?? '';
  } catch {
    return '';
  }
}

function getFormulaText(value) {
  if (value && typeof value === 'object' && typeof value.formula === 'string') {
    return value.formula.trim();
  }
  if (typeof value === 'string' && value.trim().startsWith('=')) {
    return value.trim().slice(1);
  }
  return '';
}

function normalizedFormula(value) {
  return getFormulaText(value)
    .replace(/^=/, '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

function isCopiedHeaderRow(sheet, rowNumber) {
  const nextRow = sheet.getRow(rowNumber + 1);
  const formulaB = normalizedFormula(getMergedCellValue(nextRow.getCell(2)));
  const formulaA = normalizedFormula(getMergedCellValue(nextRow.getCell(1)));
  return formulaB.includes('$B$2') || formulaA.includes('$A$2');
}

function isDateAnchorCell(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return true;
  const formula = normalizedFormula(value);
  // ExcelJS lưu công thức trong value.formula, còn value.result có thể là ngày đã cache.
  // Ví dụ TT Mài: A342 là Date; A494 có formula +A342+1.
  return /^\+?\$?A\$?\d+\+1$/i.test(formula);
}

function findDateAnchorRows(sheet) {
  const candidates = [];
  for (let rowNumber = 1; rowNumber < sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const anchorValue = getMergedCellValue(row.getCell(1));
    const columnBValue = getMergedCellValue(row.getCell(2));
    const columnBText = safeText(columnBValue).trim();
    const columnBFormula = getFormulaText(columnBValue);
    if (!isDateAnchorCell(anchorValue)) continue;
    if (columnBText || columnBFormula) continue;
    if (!isCopiedHeaderRow(sheet, rowNumber)) continue;
    candidates.push(rowNumber);
  }

  if (candidates.length <= 1) return candidates;

  // Giữ chuỗi block chi tiết có bước lặp ổn định; loại vùng tổng hợp đầu sheet.
  const gaps = candidates.slice(1).map((row, index) => row - candidates[index]);
  const gapCounts = new Map();
  for (const gap of gaps) {
    if (gap < 20 || gap > 300) continue;
    gapCounts.set(gap, (gapCounts.get(gap) || 0) + 1);
  }
  const dominantGap = [...gapCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];

  if (!dominantGap) return candidates.slice(0, 31);

  let best = [];
  let current = [candidates[0]];
  for (let index = 1; index < candidates.length; index += 1) {
    const gap = candidates[index] - candidates[index - 1];
    if (Math.abs(gap - dominantGap) <= 2) {
      current.push(candidates[index]);
    } else {
      if (current.length > best.length) best = current;
      current = [candidates[index]];
    }
  }
  if (current.length > best.length) best = current;
  return (best.length ? best : candidates).slice(0, 31);
}

function findTextHeaderRows(sheet, layout) {
  const headers = [];
  const candidateColumns = [layout.headerSearchColumn];
  for (let column = 1; column <= Math.min(sheet.columnCount, layout.lastReportColumn || sheet.columnCount); column += 1) {
    if (!candidateColumns.includes(column)) candidateColumns.push(column);
  }

  for (let rowNumber = 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
    for (const column of candidateColumns) {
      const text = safeText(getMergedCellValue(sheet.getRow(rowNumber).getCell(column))).trim();
      if (!text) continue;
      layout.headerPattern.lastIndex = 0;
      if (layout.headerPattern.test(text)) {
        headers.push(rowNumber);
        break;
      }
    }
  }
  return [...new Set(headers)];
}

function findBlocks(sheet, layout) {
  let headers = [];
  let startOffset = Number(layout.blockStartOffset || 1);
  let endOffset = Number(layout.blockEndOffset || 2);

  if (layout.blockStrategy === 'date-anchor') {
    headers = findDateAnchorRows(sheet);
  }

  if (!headers.length) {
    headers = findTextHeaderRows(sheet, layout);
    startOffset = 1;
    endOffset = 2;
  }

  if (!headers.length) {
    throw new Error(`Không tìm thấy cấu trúc ngày hợp lệ trong sheet ${sheet.name}`);
  }

  // File chuẩn phải có tối đa 31 khối ngày. Loại các kết quả nhiễu ở vùng tổng hợp.
  if (headers.length > 31) headers = headers.slice(0, 31);

  return headers.map((headerRow, index) => ({
    headerRow,
    startRow: headerRow + startOffset,
    endRow: (headers[index + 1] || (sheet.rowCount + endOffset)) - endOffset
  })).filter((block) => block.endRow >= block.startRow);
}


async function normalizeAbsoluteRelationshipTargets(inputBuffer) {
  const zip = await JSZip.loadAsync(inputBuffer);
  const relationshipFiles = Object.keys(zip.files).filter((name) => name.endsWith('.rels'));
  for (const relationshipPath of relationshipFiles) {
    const match = /^(.*)\/_rels\/([^/]+)\.rels$/.exec(relationshipPath);
    const sourcePart = relationshipPath === '_rels/.rels'
      ? ''
      : (match ? `${match[1]}/${match[2]}` : '');
    const sourceDirectory = path.posix.dirname(sourcePart);
    const xml = await zip.file(relationshipPath).async('string');
    const normalized = xml.replace(/Target="([^"]+)"/g, (whole, target) => {
      if (!target.startsWith('/')) return whole;
      const absoluteTarget = target.replace(/^\/+/, '').split(/[?#]/, 1)[0];
      const relativeTarget = sourceDirectory === '.'
        ? absoluteTarget
        : path.posix.relative(sourceDirectory, absoluteTarget);
      const suffix = target.slice(absoluteTarget.length + 1);
      return `Target="${relativeTarget}${suffix}"`;
    });
    if (normalized !== xml) zip.file(relationshipPath, normalized);
  }
  // The source workbook stores legacy comments under nonstandard nested
  // names (xl/comments/commentN.xml and commentsDrawingN.vml). ExcelJS 4.4.0
  // only recognizes xl/commentsN.xml and xl/drawings/vmlDrawingN.vml.
  // Remap the parts and their worksheet relationships in-memory so comments
  // and VML notes are parsed instead of dereferencing an undefined entry.
  for (const entryPath of Object.keys(zip.files)) {
    let match = /^xl\/comments\/comment(\d+)\.xml$/.exec(entryPath);
    if (match) {
      const targetPath = `xl/comments${match[1]}.xml`;
      const data = await zip.file(entryPath).async('nodebuffer');
      zip.file(targetPath, data);
      zip.remove(entryPath);
    }
    match = /^xl\/drawings\/commentsDrawing(\d+)\.vml$/.exec(entryPath);
    if (match) {
      const targetPath = `xl/drawings/vmlDrawing${match[1]}.vml`;
      const data = await zip.file(entryPath).async('nodebuffer');
      zip.file(targetPath, data);
      zip.remove(entryPath);
    }
  }
  for (const relationshipPath of Object.keys(zip.files).filter((name) =>
    /^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/.test(name))) {
    const xml = await zip.file(relationshipPath).async('string');
    const normalized = xml
      .replace(/Target="\.\.\/comments\/comment(\d+)\.xml"/g, 'Target="../comments$1.xml"')
      .replace(/Target="\.\.\/drawings\/commentsDrawing(\d+)\.vml"/g, 'Target="../drawings/vmlDrawing$1.vml"');
    if (normalized !== xml) zip.file(relationshipPath, normalized);
  }
  // ExcelJS 4.4.0's DrawingXform matches prefixed xdr:* element names.
  // The original Mài workbook uses the equivalent default namespace form
  // (<wsDr><twoCellAnchor>...), which ExcelJS parses as an empty drawing
  // model and later crashes on drawing.anchors during reconcile().
  // Add the xdr prefix in-memory only; keep every anchor/chart and the
  // source template bytes intact.
  for (const drawingPath of Object.keys(zip.files)) {
    if (!/^xl\/drawings\/drawing\d+\.xml$/.test(drawingPath)) continue;
    const xml = await zip.file(drawingPath).async('string');
    const prefixed = xml
      .replace(/<wsDr\b/, '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"')
      .replace(/<\/wsDr>/, '</xdr:wsDr>')
      .replace(/(<\/?)([A-Za-z_][\w.-]*)(?=[\s/>])/g, (whole, bracket, name) => bracket + 'xdr:' + name);
    if (prefixed !== xml) zip.file(drawingPath, prefixed);
  }
  // ExcelJS 4.4.0 crashes in reconcile() when a drawing .rels part exists
  // without its matching drawing XML. Such orphan relationships carry no
  // renderable drawing; remove only those orphan .rels entries in-memory.
  for (const relationshipPath of Object.keys(zip.files)) {
    const drawingRelsPrefix = 'xl/drawings/_rels/';
    const drawingRelsSuffix = '.xml.rels';
    if (relationshipPath.startsWith(drawingRelsPrefix) && relationshipPath.endsWith(drawingRelsSuffix)) {
      const drawingName = relationshipPath.slice(drawingRelsPrefix.length, -drawingRelsSuffix.length);
      if (!zip.file(`xl/drawings/${drawingName}.xml`)) zip.remove(relationshipPath);
    }
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function materializeSharedFormulas(workbook) {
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
}


const MONTH_NAMES_EN = Object.freeze([
  ['January', 'Jan'], ['February', 'Feb'], ['March', 'Mar'], ['April', 'Apr'],
  ['May', 'May'], ['June', 'Jun'], ['July', 'Jul'], ['August', 'Aug'],
  ['September', 'Sep'], ['October', 'Oct'], ['November', 'Nov'], ['December', 'Dec']
]);

const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function replaceWorkbookPeriodText(value, year, month) {
  if (typeof value !== 'string' || !value) return value;
  const monthNumber = Number(month);
  const [longMonth, shortMonth] = MONTH_NAMES_EN[monthNumber - 1];
  let next = value;

  // Chỉ thay các biểu thức kỳ/tháng rõ ràng, không thay số 7/8 đứng riêng để
  // tránh làm sai mã sản phẩm, định mức hoặc dữ liệu nguồn.
  next = next
    .replace(/\b(?:0?[1-9]|1[0-2])[\/-](?:19|20)\d{2}\b/g, `${month}-${year}`)
    .replace(/\b(?:19|20)\d{2}[\/-](?:0?[1-9]|1[0-2])\b/g, `${year}-${month}`)
    .replace(/\btháng\s+(?:0?[1-9]|1[0-2])\b/gi, `Tháng ${monthNumber}`)
    .replace(/\bmonth\s+(?:0?[1-9]|1[0-2])\b/gi, `Month ${monthNumber}`);

  for (const [sourceLong, sourceShort] of MONTH_NAMES_EN) {
    next = next
      .replace(new RegExp(`\\b${escapeRegExp(sourceLong)}\\b`, 'gi'), longMonth)
      .replace(new RegExp(`\\b${escapeRegExp(sourceShort)}\\b`, 'gi'), shortMonth);
  }
  return next;
}

function updateCellPeriod(cell, year, month, sourcePeriod) {
  const value = cell.value;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const valuePeriod = `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
    if (sourcePeriod && valuePeriod === sourcePeriod) {
      const targetYear = Number(year);
      const targetMonthIndex = Number(month) - 1;
      const lastDay = new Date(targetYear, targetMonthIndex + 1, 0).getDate();
      const targetDay = Math.min(value.getDate(), lastDay);
      cell.value = new Date(
        targetYear,
        targetMonthIndex,
        targetDay,
        value.getHours(),
        value.getMinutes(),
        value.getSeconds(),
        value.getMilliseconds()
      );
      return 1;
    }
    return 0;
  }
  if (typeof value === 'string') {
    const updated = replaceWorkbookPeriodText(value, year, month);
    if (updated !== value) cell.value = updated;
    return updated !== value ? 1 : 0;
  }
  if (!value || typeof value !== 'object') return 0;

  if (Array.isArray(value.richText)) {
    let changed = 0;
    const richText = value.richText.map((part) => {
      const text = replaceWorkbookPeriodText(String(part?.text ?? ''), year, month);
      if (text !== String(part?.text ?? '')) changed += 1;
      return { ...part, text };
    });
    if (changed) cell.value = { ...value, richText };
    return changed;
  }

  if (typeof value.formula === 'string') {
    const formula = replaceWorkbookPeriodText(value.formula, year, month);
    let result = value.result;
    let changed = formula !== value.formula;

    // ExcelJS giữ cached result của công thức. Nếu cached result vẫn là kỳ cũ
    // (ví dụ Jul) thì Excel có thể hiển thị Jul dù formula đã được thay đổi.
    // Cập nhật luôn cached result để file mở ra đúng ngay cả trước khi Excel recalc.
    if (result instanceof Date && !Number.isNaN(result.getTime())) {
      const resultPeriod = `${result.getFullYear()}-${String(result.getMonth() + 1).padStart(2, '0')}`;
      if (sourcePeriod && resultPeriod === sourcePeriod) {
        const targetYear = Number(year);
        const targetMonthIndex = Number(month) - 1;
        const lastDay = new Date(targetYear, targetMonthIndex + 1, 0).getDate();
        result = new Date(
          targetYear,
          targetMonthIndex,
          Math.min(result.getDate(), lastDay),
          result.getHours(),
          result.getMinutes(),
          result.getSeconds(),
          result.getMilliseconds()
        );
        changed = true;
      }
    } else if (typeof result === 'string') {
      const updatedResult = replaceWorkbookPeriodText(result, year, month);
      if (updatedResult !== result) {
        result = updatedResult;
        changed = true;
      }
    }

    if (changed) {
      cell.value = result === undefined
        ? { formula }
        : { formula, result };
      return 1;
    }
  }
  return 0;
}

function detectTemplatePeriod(workbook) {
  const counts = new Map();
  workbook.eachSheet((sheet) => {
    if (sheet.name === '_KTC_META') return;
    sheet.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        const value = cell.value;
        if (!(value instanceof Date) || Number.isNaN(value.getTime())) return;
        const key = `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
        counts.set(key, (counts.get(key) || 0) + 1);
      });
    });
  });
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

function updateWorkbookPeriod(workbook, year, month) {
  let replacements = 0;
  const sourcePeriod = detectTemplatePeriod(workbook);
  workbook.eachSheet((sheet) => {
    sheet.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        replacements += updateCellPeriod(cell, year, month, sourcePeriod);
      });
    });

    const headerFooter = sheet.headerFooter || {};
    for (const key of ['oddHeader', 'oddFooter', 'evenHeader', 'evenFooter', 'firstHeader', 'firstFooter']) {
      if (typeof headerFooter[key] !== 'string') continue;
      const updated = replaceWorkbookPeriodText(headerFooter[key], year, month);
      if (updated !== headerFooter[key]) {
        headerFooter[key] = updated;
        replacements += 1;
      }
    }
  });

  let meta = workbook.getWorksheet('_KTC_META');
  if (!meta) meta = workbook.addWorksheet('_KTC_META');
  meta.state = 'veryHidden';
  meta.getCell('A1').value = 'YEAR_MONTH';
  meta.getCell('B1').value = `${year}-${month}`;
  meta.getCell('A2').value = 'GENERATED_AT';
  meta.getCell('B2').value = new Date().toISOString();
  meta.getCell('A3').value = 'GENERATOR';
  meta.getCell('B3').value = 'KTC_DESKTOP_COMPANY_EXCEL_V4';
  meta.getCell('A4').value = 'TEMPLATE_PERIOD';
  meta.getCell('B4').value = sourcePeriod || '';
  return replacements;
}

function assertWorkbookPeriod(workbook, year, month) {
  const meta = workbook.getWorksheet('_KTC_META');
  const actual = safeText(meta?.getCell('B1')?.value).slice(0, 7);
  const expected = `${year}-${month}`;
  if (actual !== expected) {
    throw new Error(`Kỳ workbook không hợp lệ: yêu cầu ${expected}, nhận ${actual || 'trống'}`);
  }
}

function clearReportRow(row, lastColumn) {
  for (let column = 1; column <= lastColumn; column += 1) {
    const cell = row.getCell(column);
    const value = cell.value;
    // Template formulas (including shared/array formulas) are part of the
    // original workbook contract. Clear only input cells; never erase formulas.
    if (isFormulaValue(value)) continue;
    if (typeof cell.note === 'string' && cell.note.startsWith('KH máy: ')) cell.note = undefined;
    cell.value = null;
  }
}

function clearBlock(sheet, block, layout) {
  for (let rowNumber = block.startRow; rowNumber <= block.endRow; rowNumber += 1) {
    // Keep the template's original row visibility and formatting unchanged.
    clearReportRow(sheet.getRow(rowNumber), layout.lastReportColumn);
  }
}

function sumDetails(items, valueKey) {
  return (items || []).reduce((sum, item) => sum + num(item?.[valueKey]), 0);
}

function getMetrics(report, processCode = report.process_code) {
  const isMaiDo = ['MAI','DO'].includes(normalizeCode(processCode));
  const ok = num(report.tt_ok ?? report.ok_quantity ?? report.ok);
  const totalNg = sumDetails(report.defects, 'quantity');
  const isGiaCongMachine = normalizeCode(report.process_code) === 'GC' && String(report.operation_mode || '').toUpperCase() === 'MACHINE';
  // Preserve the approved row's hours; group attendance is a separate ledger.
  const savedHours = value => {
    const hours = asNumber(value);
    return hours !== null && hours >= 0 ? hours : null;
  };
  const workerTotalTime = savedHours(report.total_time);
  const workerDeductionTime = savedHours(report.deduction_time);
  const totalTime = isGiaCongMachine
    ? workerTotalTime
    : (num(report.total_time) || (num(report.actual_time ?? report.working_time ?? report.work_time) + sumDetails(report.deductions, 'hours')));
  let actualTime = isGiaCongMachine
    ? savedHours(report.actual_time)
    : num(report.actual_time ?? report.working_time ?? report.work_time);
  // Approved historical snapshot takes precedence over mutable worker master data.
  const snapshot = report.training_percent_snapshot;
  const trainingSource = snapshot !== null && snapshot !== undefined && String(snapshot).trim() !== ''
    ? snapshot : report.training_percent;
  const rawTraining = trainingSource === null || trainingSource === undefined || String(trainingSource).trim() === ''
    ? 100 : num(trainingSource);
  const savedTraining = asNumber(snapshot);
  const trainingPercent = isMaiDo ? (savedTraining !== null && savedTraining >= 0 && savedTraining <= 100 ? savedTraining : null) : Math.min(100, Math.max(0, rawTraining));
  const trainingFactor = trainingPercent === null ? null : trainingPercent / 100;
  // Không làm tròn định mức theo giờ. Nhiều mã có định mức thập phân
  // (ví dụ 6.315789 SP/giờ); làm tròn sẽ khiến TT và tỷ lệ đạt sai.
  const standardOutput = num(report.standard_output ?? report.standard_output_per_hour ?? report.standard);
  const countedNg = (report.defects || []).reduce((sum, item) => {
    return sum + num(item.quantity);
  }, 0);
  const hasActualOutput = report.actual_output !== null && report.actual_output !== undefined && safeText(report.actual_output).trim() !== '';
  const actualOutput = isMaiDo ? asNumber(report.actual_output) : hasActualOutput ? num(report.actual_output) : ok + countedNg;
  if (isMaiDo) {
    actualTime = asNumber(report.actual_time);
    const gross = asNumber(report.total_time), deduction = asNumber(report.deduction_time);
    if (normalizeCode(processCode) === 'DO' && actualTime === 0 && (normalizeCode(report.operation_mode) === 'MACHINE' || Number((report.machinePerformance || report.machine_performance)?.machine_count || 0) > 0) && gross !== null && deduction !== null && deduction >= 0 && gross >= deduction) actualTime = gross - deduction;
  }
  const outputPerHour = actualTime > 0 && (!isMaiDo || (actualOutput !== null && actualOutput >= 0)) ? actualOutput / actualTime : isMaiDo ? null : 0;
  const target = isMaiDo ? calculateMaiDoTarget({hours: actualTime, hourlyStandard: asNumber(report.standard_output), factor: trainingFactor, output: asNumber(report.actual_output)}) : null;
  const achievement = isMaiDo ? target.achievement : standardOutput > 0 ? outputPerHour / standardOutput : 0;
  const ngRate = (ok + totalNg) > 0 ? totalNg / (ok + totalNg) : 0;
  const savedDeduction = asNumber(report.deduction_time);
  const deductionTotal = isMaiDo ? (savedDeduction !== null && savedDeduction >= 0 ? savedDeduction : null) : isGiaCongMachine ? workerDeductionTime : sumDetails(report.deductions, 'hours');
  const changeCount = (report.deductions || []).filter((item) =>
    normalizeCode(item.deduction_type_code || item.deduction_code || item.code || item.deduction_name) === 'CHUYEN_MA' && num(item.hours) > 0
  ).length;

  return {
    ok,
    totalNg,
    actualTime,
    totalTime,
    trainingPercent,
    standardOutput,
    plannedOutput: target?.plannedOutput ?? null,
    actualOutput,
    outputPerHour,
    achievement,
    ngRate,
    deductionTotal,
    changeCount
  };
}

function writeDetailColumns(row, report, layout, deductionTypes, defectTypes) {
  if (layout.deductionCodeColumns) {
    const totalsByColumn = new Map();
    for (const item of report.deductions || []) {
      const code = normalizeCode(item.deduction_type_code || item.deduction_code || item.code || item.deduction_name);
      const column = layout.deductionCodeColumns[code];
      if (column) totalsByColumn.set(column, (totalsByColumn.get(column) || 0) + num(item.hours));
    }
    for (const [column, value] of totalsByColumn) setCell(row, column, value, '0.00');
  } else {
    const [start, end] = layout.deductions;
    const totalsByType = new Map();
    for (const item of report.deductions || []) {
      const typeId = Number(item.deduction_type_id);
      if (Number.isNaN(typeId)) continue;
      totalsByType.set(typeId, (totalsByType.get(typeId) ?? 0) + num(item.hours));
    }
    deductionTypes.slice(0, end - start + 1).forEach((type, index) => {
      const value = totalsByType.get(Number(type.id)) ?? 0;
      setCell(row, start + index, value, '0.00');
    });
  }

  if (layout.defectCodeColumns) {
    const totalsByColumn = new Map();
    for (const item of report.defects || []) {
      const code = normalizeCode(item.defect_type_code || item.defect_code || item.code || item.defect_name);
      const column = layout.defectCodeColumns[code];
      if (column) totalsByColumn.set(column, (totalsByColumn.get(column) || 0) + num(item.quantity));
    }
    for (const [column, value] of totalsByColumn) setCell(row, column, value, '#,##0');
  } else {
    const [start, end] = layout.defects;
    const totalsByType = new Map();
    for (const item of report.defects || []) {
      const typeId = Number(item.defect_type_id);
      if (Number.isNaN(typeId)) continue;
      totalsByType.set(typeId, (totalsByType.get(typeId) ?? 0) + num(item.quantity));
    }
    defectTypes.slice(0, end - start + 1).forEach((type, index) => {
      const value = totalsByType.get(Number(type.id)) ?? 0;
      setCell(row, start + index, value, '#,##0');
    });
  }
}



function getMachineLines(report) {
  if (Array.isArray(report.machineLines)) return report.machineLines;
  if (Array.isArray(report.machine_lines)) return report.machine_lines;
  if (Array.isArray(report.machines)) return report.machines;
  if (Array.isArray(report.machine_details)) return report.machine_details;
  return [];
}

function getMachineText(report) {
  const direct = safeText(report.machine_no || report.machine_code).trim();
  const codes = getMachineLines(report)
    .map((item) => safeText(item.machine_no || item.machine_code || item.code).trim())
    .filter(Boolean);
  return [...new Set([direct, ...codes].filter(Boolean))].join(', ');
}

function setFormula(row, column, formula, result, format) {
  if (!column) return;
  const cell = row.getCell(column);
  cell.value = { formula, result: result ?? 0 };
  if (format) cell.numFmt = format;
}

function plannedOutputFormula(rowNumber) {
  const parts = [];
  for (let headerRow = 5; headerRow <= 17; headerRow += 2) {
    const valueRow = headerRow + 1;
    parts.push(`H${rowNumber}*F${rowNumber}*SUMIF('KẾ HOẠCH'!$B$${headerRow}:$CK$${headerRow},AA${rowNumber},'KẾ HOẠCH'!$B$${valueRow}:$CK$${valueRow})`);
  }
  return parts.join('+');
}

function clearGiaCongRow(row, layout) {
  for (let column = 1; column <= layout.lastReportColumn; column += 1) {
    row.getCell(column).value = null;
  }
}

function writeGiaCongRow(sheet, rowNumber, report, layout, sequence) {
  const row = sheet.getRow(rowNumber);
  const fixed = layout.fixed;
  const metrics = getMetrics(report);
  const workDate = toExcelDate(report.work_date);
  const dateSerial = workDate ? Math.floor((workDate.getTime() - new Date(1899, 11, 30).getTime()) / 86400000) : 0;

  row.hidden = false;
  clearGiaCongRow(row, layout);

  setCell(row, fixed.sequence, sequence, '0');
  setCell(row, fixed.workerCode, safeText(report.worker_code));
  // Ghi trực tiếp tên công nhân từ DB. Không dùng VLOOKUP vì mã NV trong
  // sheet nguồn có thể là số trong khi API trả chuỗi, gây #N/A; đồng thời
  // tuyệt đối không fallback sang trường `name` vì trường đó có thể là tên SP.
  setCell(row, fixed.workerName, safeText(
    report.full_name || report.worker_name || report.worker_full_name || report.user_full_name
  ));
  setCell(row, fixed.machine, getMachineText(report));
  setCell(row, fixed.shift, safeText(report.shift).toUpperCase());
  setCell(row, fixed.training, metrics.trainingPercent / 100, '0%');
  setCell(row, fixed.totalTime, metrics.totalTime, '0.00');

  writeDetailColumns(row, report, layout, [], []);

  if (normalizeCode(report.process_code) === 'GC' && normalizeCode(report.operation_mode) === 'MACHINE') {
    setCell(row, fixed.deductionTotal, metrics.deductionTotal, '0.00');
    setCell(row, fixed.actualTime, metrics.actualTime, '0.00');
  } else {
    setFormula(row, fixed.deductionTotal, `SUM(K${rowNumber}:Z${rowNumber})`, metrics.deductionTotal, '0.00');
    setFormula(row, fixed.actualTime, `MAX(0,G${rowNumber}-J${rowNumber})`, metrics.actualTime, '0.00');
  }
  setCell(row, fixed.changeCount, metrics.changeCount, '0');
  setCell(row, fixed.product, safeText(report.product_code || report.product_name));
  const missingGcHours = normalizeCode(report.process_code) === 'GC' && normalizeCode(report.operation_mode) === 'MACHINE' && metrics.actualTime === null;
  if (missingGcHours) {
    setCell(row, fixed.standardOutput, null, '#,##0.00');
    setCell(row, fixed.achievement, null, '0.00%');
    setCell(row, fixed.outputPerHour, null, '#,##0');
  } else {
    setFormula(row, fixed.standardOutput, plannedOutputFormula(rowNumber), metrics.standardOutput * metrics.actualTime * (metrics.trainingPercent / 100), '#,##0.00');
    setFormula(row, fixed.achievement, `IFERROR(AC${rowNumber}/AB${rowNumber},0)`, metrics.achievement, '0.00%');
    setFormula(row, fixed.outputPerHour, `IFERROR(AC${rowNumber}/H${rowNumber},0)`, metrics.outputPerHour, '#,##0');
  }
  setCell(row, fixed.actualOutput, metrics.actualOutput, '#,##0');
  setCell(row, fixed.workDate, workDate, 'dd/mm/yyyy');
  setCell(row, fixed.ok, metrics.ok, '#,##0');
  setFormula(row, fixed.totalNg, `SUM(AJ${rowNumber}:BB${rowNumber})`, metrics.totalNg, '#,##0');
  setFormula(row, fixed.ngRate, `IFERROR(AH${rowNumber}/AC${rowNumber},0)`, metrics.ngRate, '0.00%');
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

function writeRow(sheet, rowNumber, report, layout, deductionTypes, defectTypes, sequence) {
  if (layout === LAYOUTS.GIA_CONG) {
    writeGiaCongRow(sheet, rowNumber, report, layout, sequence);
    return;
  }
  const row = sheet.getRow(rowNumber);
  const fixed = layout.fixed;
  const metrics = getMetrics(report, layout === LAYOUTS.MAI ? 'MAI' : 'DO');

  clearReportRow(row, layout.lastReportColumn);

  setCell(row, fixed.sequence, sequence, '0');
  setCell(row, fixed.workerCode, safeText(report.worker_code));
  setCell(row, fixed.workerName, safeText(
    report.full_name || report.worker_name || report.worker_full_name || report.user_full_name
  ));
  setCell(row, fixed.machine, getMachineText(report));
  if (layout === LAYOUTS.MAI) {
    setCell(row, fixed.grindingSeconds, reportGrindingSeconds(report), '0.00');
    if (normalizeCode(report.operation_mode) === 'MACHINE') {
      const performance = report.machinePerformance ?? report.machine_performance;
      const capacity = asNumber(report.machinePlannedOutput ?? report.machine_planned_output ?? performance?.maximum_output);
      const status = report.runHoursStatus ?? performance?.runHoursStatus;
      row.getCell(fixed.machine).note = 'KH máy: ' + (capacity === null ? 'Chưa xác định' : String(capacity)) + (status === 'MISSING_RUN_HOURS' ? '\nMISSING_RUN_HOURS' : '');
    }
  }
  if (layout === LAYOUTS.DO) {
    setCell(row, fixed.relatedGrindingMachine, reportExtraValue(report, 'grinding_machine_no'));
  }
  setCell(row, fixed.shift, safeText(report.shift));
  setCell(row, fixed.training, metrics.trainingPercent === null ? null : metrics.trainingPercent / 100, '0%');
  setCell(row, fixed.totalTime, metrics.totalTime, '0.00');
  setCell(row, fixed.actualTime, metrics.actualTime, '0.00');
  setCell(row, fixed.changeCount, metrics.changeCount, '0');
  setCell(row, fixed.deductionTotal, metrics.deductionTotal, '0.00');
  setCell(row, fixed.product, safeText(report.product_code || report.product_name));
  setCell(row, fixed.standardOutput, metrics.plannedOutput, '#,##0.000000');
  setCell(row, fixed.actualOutput, metrics.actualOutput, '#,##0');
  setCell(row, fixed.achievement, metrics.achievement, '0.00%');
  setCell(row, fixed.workDate, toExcelDate(report.work_date), 'dd/mm/yyyy');
  setCell(row, fixed.outputPerHour, metrics.outputPerHour, '#,##0');
  setCell(row, fixed.ok, metrics.ok, '#,##0');
  setCell(row, fixed.totalNg, metrics.totalNg, '#,##0');
  setCell(row, fixed.ngRate, metrics.ngRate, '0.00%');

  writeDetailColumns(row, report, layout, deductionTypes, defectTypes);
  if (layout === LAYOUTS.MAI && !report.legacyMaiMachine) {
    row.getCell(9).value = asNumber(report.total_time);
    row.getCell(10).value = metrics.actualTime !== null && metrics.actualTime >= 0 ? metrics.actualTime : null;
    row.getCell(33).value = metrics.plannedOutput;
    row.getCell(34).value = metrics.actualOutput;
    row.getCell(35).value = metrics.achievement;
    row.getCell(37).value = metrics.outputPerHour;
  }
  if (layout === LAYOUTS.MAI && report.legacyMaiMachine) {
    const { run, plan } = report.legacyMaiMachine;
    row.getCell(9).value = report.total_time;
    row.getCell(10).value = run;
    row.getCell(33).value = plan;
    row.getCell(34).value = report.actual_output;
    row.getCell(35).value = plan > 0 && report.actual_output !== null ? report.actual_output / plan : null;
    row.getCell(37).value = run > 0 && report.actual_output !== null ? report.actual_output / run : null;
    row.getCell(5).note = 'KH máy: ' + (plan === null ? 'Chưa xác định' : String(plan)) + '\nGiờ chạy máy: ' + (run === null ? 'Chưa xác định\nMISSING_RUN_HOURS' : String(run));
  }
}

function isValidReport(report) {
  if (!report) return false;
  const hasWorker = Boolean(safeText(report.worker_code).trim());
  const hasProduct = Boolean(safeText(report.product_code || report.product_name).trim());
  return hasWorker && hasProduct && Boolean(dateKey(report.work_date));
}

async function buildCompanyExcelLocal({ appPath, date, groupCode, payload, existingFilePath }) {
  const group = GROUPS[safeText(groupCode).toUpperCase()];
  if (!group) throw new Error('Nhóm file Excel không hợp lệ');

  const [year, month] = safeText(date).split('-');
  const groupData = payload?.groups?.[group.code];
  if (!groupData) throw new Error(`Backend thiếu dữ liệu ${group.code}`);

  const workbook = new ExcelJS.Workbook();
  const templateCandidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'templates', group.template) : '',
    path.join(appPath, 'assets', 'templates', group.template),
    path.resolve(__dirname, '..', 'assets', 'templates', group.template),
    path.resolve(__dirname, '..', '..', 'backend', 'templates', group.template)
  ].filter(Boolean);
  const templatePath = templateCandidates.find((candidate) => fs.existsSync(candidate));
  if (!templatePath) {
    throw new Error(`Không tìm thấy template Excel công ty ${group.template}. Đã kiểm tra: ${templateCandidates.join(' | ')}`);
  }

  // Luôn dựng lại từ template chuẩn của ứng dụng. Không dùng file tháng đang
  // tồn tại hoặc .pending.xlsx làm nguồn vì chúng có thể chứa kỳ cũ (Jul/07)
  // và dữ liệu DB của lần đồng bộ trước.
  const sourcePath = templatePath;
  await workbook.xlsx.readFile(sourcePath);
  materializeSharedFormulas(workbook);
  const periodReplacementCount = updateWorkbookPeriod(workbook, year, month);
  assertWorkbookPeriod(workbook, year, month);
  workbook.calcProperties.fullCalcOnLoad = true;
  workbook.calcProperties.forceFullCalc = true;
  workbook.calcProperties.calcMode = 'auto';

  for (const sheetConfig of group.sheets) {
    const selected = (groupData.processes || []).filter((item) =>
      sheetConfig.processCodes.includes(safeText(item.process?.process_code).toUpperCase())
    );

    const reports = selected
      .flatMap((item) => item.reports || [])
      .filter(isValidReport)
      .sort((a, b) => dateKey(a.work_date).localeCompare(dateKey(b.work_date))
        || safeText(a.approved_at || a.created_at || a.entry_date || a.work_date).localeCompare(safeText(b.approved_at || b.created_at || b.entry_date || b.work_date))
        || safeText(a.worker_code).localeCompare(safeText(b.worker_code), undefined, { numeric: true })
        || safeText(a.machine_no).localeCompare(safeText(b.machine_no), undefined, { numeric: true })
        || Number(a.id) - Number(b.id));

    if (group.code === 'MAI_DO' && sheetConfig.layout === 'MAI') {
      const maiReports = reports;
      const yearMonth = `${year}-${month}`;
      const workerSheet = workbook.addWorksheet('KH công nhân Mài');
      workerSheet.addRow(['Ngày', 'Mã công nhân', 'Ca', 'ID báo cáo', 'Giờ thực tế', 'Định mức giờ', 'Tỷ lệ đào tạo', 'KH công nhân', 'TT', 'TT/KH']);
      for (const report of maiReports) {
        const hours = asNumber(report.actual_time);
        const rate = asNumber(report.standard_output);
        const training = asNumber(report.training_percent_snapshot);
        const factor = training !== null && training >= 0 && training <= 100 ? training / 100 : null;
        const output = asNumber(report.actual_output);
        const target = calculateMaiDoTarget({ hours, hourlyStandard: rate, factor, output });
        const row = workerSheet.addRow([dateKey(report.work_date), report.worker_code, report.shift, report.id,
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
      const nullable = value => { const number = asNumber(value); return number !== null && number >= 0 ? number : null; };
      for (const report of maiReports) {
        if (normalizeCode(report.operation_mode) !== 'MACHINE') continue;
        const lines = getMachineLines(report).slice().sort((a, b) => num(a.sort_order) - num(b.sort_order) || num(a.id) - num(b.id));
        for (const line of lines.length ? lines : [null]) {
          const hours = nullable(line?.actual_time_hours);
          const rate = nullable(line?.standard_output);
          const plan = nullable(line?.maximum_output) ?? (hours === null || rate === null ? null : hours * rate);
          const output = line ? Math.max(0, num(line.ok_quantity)) + Math.max(0, num(line.ng_quantity)) : null;
          const machine = String(line?.machine_code ?? report.machine_no ?? '').trim();
          const product = String(line?.product_code ?? report.product_code ?? '').trim()
            || String(line?.product_code ?? report.product_name ?? '').trim();
          const row = machineSheet.addRow([dateKey(report.work_date), machine,
            product, report.id, line?.id ?? null,
            hours, plan, output, plan > 0 && output !== null ? output / plan : null,
            hours === null ? 'MISSING_RUN_HOURS' : '']);
          row.getCell(9).numFmt = '0.00%';
        }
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
    }

    const deductionTypes = uniqueBy(
      selected.flatMap((item) => item.deductionTypes || []),
      (item) => String(item.id || normalizeCode(item.deduction_code || item.code))
    );
    const defectTypes = uniqueBy(
      selected.flatMap((item) => item.defectTypes || []),
      (item) => String(item.id || normalizeCode(item.defect_code || item.code))
    );

    const sheet = workbook.getWorksheet(sheetConfig.sheetName);
    if (!sheet) throw new Error(`Thiếu sheet ${sheetConfig.sheetName}`);
    const layout = LAYOUTS[sheetConfig.layout];
    const blocks = findBlocks(sheet, layout);

    // Chỉ làm sạch vùng dữ liệu của sheet đích. Các sheet nguồn khác được giữ nguyên tuyệt đối.
    for (const block of blocks) clearBlock(sheet, block, layout);

    const reportsByDay = new Map();
    const legacyReports = sheetConfig.layout === 'MAI' ? reports.flatMap(report => {
      if (normalizeCode(report.operation_mode) !== 'MACHINE') return [report];
      const nullable = value => { const number = asNumber(value); return number !== null && number >= 0 ? number : null; };
      const lines = getMachineLines(report).slice().sort((a, b) => num(a.sort_order) - num(b.sort_order) || num(a.id) - num(b.id));
      const parseDetail = value => {
        if (Array.isArray(value)) return value;
        try {
          const parsed = typeof value === 'string' ? JSON.parse(value) : value;
          return Array.isArray(parsed) ? parsed : Array.isArray(parsed?.defects) ? parsed.defects : [];
        } catch (_error) { return []; }
      };
      return (lines.length ? lines : [null]).map(line => {
        const deductions = parseDetail(line?.deductions ?? line?.deductions_json).map(item => ({
          deduction_type_id: Number(item?.deduction_type_id ?? item?.id) || undefined,
          deduction_code: String(item?.deduction_code ?? item?.code ?? '').trim(),
          deduction_name: String(item?.deduction_name ?? item?.name ?? '').trim(),
          hours: Math.max(0, num(item?.hours ?? item?.time))
        })).filter(item => item.hours > 0);
        const deductionHours = deductions.length ? deductions.reduce((sum, item) => sum + item.hours, 0)
          : Math.max(0, num(line?.deduction_time_hours), num(line?.adjustment_minutes) / 60);
        const run = nullable(line?.actual_time_hours);
        const rate = nullable(line?.standard_output);
        const plan = nullable(line?.maximum_output) ?? (run === null || rate === null ? null : run * rate);
        const ok = line ? Math.max(0, num(line.ok_quantity)) : null;
        const ng = line ? Math.max(0, num(line.ng_quantity)) : null;
        return { ...report, machine_no: line?.machine_code ?? report.machine_no,
          product_code: line?.product_code ?? report.product_code, product_name: line?.product_code ?? report.product_name,
          machineLines: line ? [line] : [], actual_time: run, total_time: nullable(line?.machine_time_hours),
          deduction_time: line ? deductionHours : null, actual_output: line ? ok + ng : null,
          tt_ok: ok, tt_ng: ng, standard_time_seconds: line?.standard_time_seconds,
          deductions,
          defects: parseDetail(line?.defects ?? line?.defects_json),
          legacyMaiMachine: { run, plan } };
      });
    }) : reports;
    for (const report of legacyReports) {
      const key = dateKey(report.work_date);
      const day = Number(key.slice(8, 10));
      if (!reportsByDay.has(day)) reportsByDay.set(day, []);
      reportsByDay.get(day).push(report);
    }

    for (const [day, dayReports] of reportsByDay) {
      const block = blocks[day - 1];
      if (!block) continue;
      const capacity = block.endRow - block.startRow + 1;
      if (dayReports.length > capacity) {
        throw new Error(`Ngày ${day} có ${dayReports.length} báo cáo, vượt sức chứa ${capacity} dòng của sheet ${sheet.name}`);
      }
      dayReports.forEach((report, index) => {
        writeRow(sheet, block.startRow + index, report, layout, deductionTypes, defectTypes, index + 1);
      });
    }
    if (sheetConfig.layout === 'MAI') { guardMaiSummaryFormulas(sheet); guardMaiDailySnapshot(workbook); guardMaiMonthlySnapshot(workbook, reports); guardMaiLinkedSummary(workbook); guardMaiMixedBasis(workbook, reports); labelMaiLegacySummary(workbook); }
  }

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return {
    buffer,
    fileName: group.fileName({ year, month }),
    groupTitle: group.title,
    sourcePath,
    reusedExistingFile: false,
    requestedYearMonth: `${year}-${month}`,
    periodReplacementCount
  };
}


const PROCESS_REPORT_GROUPS = Object.freeze({
  GC: {
    key: 'GC', processCode: 'GC', processName: 'Gia công', slug: 'Gia-cong',
    groupCode: 'GIA_CONG', processCodes: ['GC'], template: 'bao-cao-cat-long-export.xlsx',
    sheets: [{ processCodes: ['GC'], sheetName: 'Cắt lồng', layout: 'GIA_CONG' }],
    fileName: ({ month, year }) => `04_CAT_LONG_${month}-${year}.xlsx`
  },
  MAI: {
    key: 'MAI', processCode: 'MAI', processName: 'Mài', slug: 'Mai',
    groupCode: 'MAI_DO', processCodes: ['MAI'], template: 'TT_MAI_TEMPLATE.xlsx',
    sheets: [{ processCodes: ['MAI'], sheetName: 'TT Mài', layout: 'MAI' }],
    fileName: ({ month, year }) => `05_MAI_${month}-${year}.xlsx`
  },
  DO: {
    key: 'DO', processCode: 'DO', processName: 'Đo', slug: 'Do',
    groupCode: 'MAI_DO', processCodes: ['DO'], template: 'TT_DO_TEMPLATE.xlsx',
    sheets: [{ processCodes: ['DO'], sheetName: 'TT Đo', layout: 'DO' }],
    fileName: ({ month, year }) => `06_DO_${month}-${year}.xlsx`
  }
});

function resolveProcessReportGroup(processCode) {
  const code = safeText(processCode).toUpperCase();
  if (code === 'GC') return PROCESS_REPORT_GROUPS.GC;
  if (code === 'MAI') return PROCESS_REPORT_GROUPS.MAI;
  if (code === 'DO') return PROCESS_REPORT_GROUPS.DO;
  throw new Error(`Chưa có mẫu báo cáo công đoạn cho ${processCode}.`);
}

function assertDistinctMaiDoTemplates(templatePath, config) {
  if (!['MAI', 'DO'].includes(config.key)) return;
  const counterpart = PROCESS_REPORT_GROUPS[config.key === 'MAI' ? 'DO' : 'MAI'];
  const counterpartPath = path.join(path.dirname(templatePath), counterpart.template);
  if (!fs.existsSync(counterpartPath)) {
    throw new Error(`Thiếu template riêng của công đoạn ${counterpart.processName}: ${counterpart.template}`);
  }
  const currentHash = crypto.createHash('sha256').update(fs.readFileSync(templatePath)).digest('hex');
  const counterpartHash = crypto.createHash('sha256').update(fs.readFileSync(counterpartPath)).digest('hex');
  if (currentHash === counterpartHash) {
    throw new Error('Template Mài và Đo đang trùng nội dung. Không xuất báo cáo để tránh áp dụng sai màu sắc/định dạng của công đoạn.');
  }
}

function selectProcessItems(payload, config, processCodes) {
  const sourceGroup = payload?.groups?.[config.groupCode];
  if (!sourceGroup) throw new Error(`Backend thiếu dữ liệu ${config.groupCode}.`);
  return (sourceGroup.processes || []).filter((item) =>
    processCodes.includes(safeText(item?.process?.process_code).toUpperCase())
  );
}

function reportTimeKey(report) {
  return safeText(report.approved_at || report.created_at || report.entry_date || report.work_date);
}

function sortReports(reports) {
  return reports
    .filter(isValidReport)
    .sort((a, b) => dateKey(a.work_date).localeCompare(dateKey(b.work_date))
      || reportTimeKey(a).localeCompare(reportTimeKey(b))
      || safeText(a.worker_code).localeCompare(safeText(b.worker_code), undefined, { numeric: true })
      || safeText(a.machine_no).localeCompare(safeText(b.machine_no), undefined, { numeric: true })
      || Number(a.id) - Number(b.id));
}

function writeReportsIntoTemplateSheet({ sheet, layout, reports, deductionTypes, defectTypes }) {
  const blocks = findBlocks(sheet, layout);
  if (!blocks.length) throw new Error(`Không xác định được vùng dữ liệu của sheet ${sheet.name}.`);

  for (const block of blocks) clearBlock(sheet, block, layout);

  const reportsByDay = new Map();
  for (const report of reports) {
    const key = dateKey(report.work_date);
    const day = Number(key.slice(8, 10));
    if (!reportsByDay.has(day)) reportsByDay.set(day, []);
    reportsByDay.get(day).push(report);
  }

  // Mẫu báo cáo thật có thể bố trí theo từng ngày hoặc một vùng liên tục.
  // Khi có đủ block ngày, ghi đúng block của ngày. Nếu mẫu chỉ có một vùng,
  // ghi tuần tự nhưng vẫn giữ cột ngày của từng dòng.
  if (blocks.length >= 28) {
    for (const [day, dayReports] of reportsByDay) {
      const block = blocks[day - 1];
      if (!block) continue;
      const capacity = block.endRow - block.startRow + 1;
      if (dayReports.length > capacity) {
        throw new Error(`Ngày ${day} có ${dayReports.length} báo cáo, vượt ${capacity} dòng của sheet ${sheet.name}.`);
      }
      dayReports.forEach((report, index) => {
        writeRow(sheet, block.startRow + index, report, layout, deductionTypes, defectTypes, index + 1);
      });
    }
    return;
  }

  const detailBlock = blocks[0];
  const capacity = detailBlock.endRow - detailBlock.startRow + 1;
  if (reports.length > capacity) {
    throw new Error(`Có ${reports.length} báo cáo, vượt ${capacity} dòng của sheet ${sheet.name}.`);
  }
  let previousDate = '';
  let sequenceInDate = 0;
  reports.forEach((report, index) => {
    const currentDate = dateKey(report.work_date);
    sequenceInDate = currentDate !== previousDate ? 1 : sequenceInDate + 1;
    writeRow(sheet, detailBlock.startRow + index, report, layout, deductionTypes, defectTypes, sequenceInDate);
    previousDate = currentDate;
  });
}

async function buildProcessExcelLocal({ appPath, date, processCode, payload }) {
  const config = resolveProcessReportGroup(processCode);
  const [year, month] = safeText(date).split('-');
  const templateCandidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'templates', config.template) : '',
    path.join(appPath, 'assets', 'templates', config.template),
    path.resolve(__dirname, '..', 'assets', 'templates', config.template),
    path.resolve(__dirname, '..', '..', 'backend', 'templates', config.template)
  ].filter(Boolean);
  const existingCandidates = [...new Set(templateCandidates)].filter((candidate) => fs.existsSync(candidate));
  if (!existingCandidates.length) {
    throw new Error(`Không tìm thấy file báo cáo mẫu ${config.template}. Đã kiểm tra: ${templateCandidates.join(' | ')}`);
  }

  // A stale packaged copy can have the same filename but be a completely
  // different workbook. Accept a candidate only if its required process sheet
  // and date-block structure match the selected process layout.
  let templatePath = '';
  let workbook = null;
  const rejectedCandidates = [];
  for (const candidate of existingCandidates) {
    try {
      const candidateWorkbook = new ExcelJS.Workbook();
      const sourceBuffer = fs.readFileSync(candidate);
      const compatibleBuffer = await normalizeAbsoluteRelationshipTargets(sourceBuffer);
      await candidateWorkbook.xlsx.load(compatibleBuffer);
      materializeSharedFormulas(candidateWorkbook);
      const candidateSheet = candidateWorkbook.getWorksheet(config.sheets[0].sheetName);
      if (!candidateSheet) throw new Error(`thiếu sheet ${config.sheets[0].sheetName}`);
      const candidateLayout = LAYOUTS[config.sheets[0].layout];
      const candidateBlocks = findBlocks(candidateSheet, candidateLayout);
      if (!candidateBlocks.length) throw new Error('không nhận diện được vùng dữ liệu');
      templatePath = candidate;
      workbook = candidateWorkbook;
      break;
    } catch (error) {
      rejectedCandidates.push(`${candidate}: ${error.message}`);
    }
  }
  if (!workbook || !templatePath) {
    throw new Error(`Không tìm được template ${config.template} đúng cấu trúc ${config.sheets[0].sheetName}. ${rejectedCandidates.join(' | ')}`);
  }

  assertDistinctMaiDoTemplates(templatePath, config);
  materializeSharedFormulas(workbook);
  const periodReplacementCount = updateWorkbookPeriod(workbook, year, month);
  workbook.calcProperties.fullCalcOnLoad = true;
  workbook.calcProperties.forceFullCalc = true;
  workbook.calcProperties.calcMode = 'auto';

  let reportCount = 0;
  for (const sheetConfig of config.sheets) {
    const selected = selectProcessItems(payload, config, sheetConfig.processCodes);
    const reports = sortReports(selected.flatMap((item) => item.reports || []));
    reportCount += reports.length;

    const deductionTypes = uniqueBy(
      selected.flatMap((item) => item.deductionTypes || []),
      (item) => String(item.id || normalizeCode(item.deduction_code || item.code))
    );
    const defectTypes = uniqueBy(
      selected.flatMap((item) => item.defectTypes || []),
      (item) => String(item.id || normalizeCode(item.defect_code || item.code))
    );

    const sheet = workbook.getWorksheet(sheetConfig.sheetName);
    if (!sheet) throw new Error(`File báo cáo mẫu thiếu sheet ${sheetConfig.sheetName}.`);
    const layout = LAYOUTS[sheetConfig.layout];
    if (!layout) throw new Error(`Thiếu cấu hình bố cục ${sheetConfig.layout}.`);

    writeReportsIntoTemplateSheet({ sheet, layout, reports, deductionTypes, defectTypes });
  }

  let meta = workbook.getWorksheet('_KTC_META');
  if (!meta) meta = workbook.addWorksheet('_KTC_META');
  meta.state = 'veryHidden';
  meta.getCell('A6').value = 'EXPORT_KIND';
  meta.getCell('B6').value = 'PROCESS_REPORT_SAMPLE';
  meta.getCell('A7').value = 'PROCESS_GROUP';
  meta.getCell('B7').value = config.key;

  // Preserve every source worksheet's original visibility/state. Only the
  // matching process sheet receives data; do not mutate the workbook structure.
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return {
    buffer,
    fileName: config.fileName({ month, year }),
    processCode: config.processCode,
    processName: config.processName,
    reportGroup: config.key,
    reportCount,
    localBuild: true,
    sourcePath: templatePath,
    templateKind: 'PROCESS_REPORT_SAMPLE',
    targetSheets: config.sheets.map((item) => item.sheetName),
    requestedYearMonth: `${year}-${month}`,
    periodReplacementCount
  };
}

module.exports = { buildCompanyExcelLocal, buildProcessExcelLocal, _private: { getMetrics, normalizeAbsoluteRelationshipTargets } };
