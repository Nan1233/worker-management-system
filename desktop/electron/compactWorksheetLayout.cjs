'use strict';

// Excel widths are character units, not pixels. Estimate display widths
// conservatively at a readable 10–11 pt and wrap long text instead of shrinking
// fonts below the minimum. This is presentation-only: no value/formula edits.
const FONT_DATA = 10;
const FONT_HEADER = 11;
const ZOOM = 85;
const HARD_MAX = 80;
const numberFormat = (digits, grouping = true) => new Intl.NumberFormat('en-US', {
  minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: grouping
});
const integer = numberFormat(0);
const decimal = numberFormat(2);
function displayed(cell) {
  const raw = cell.value;
  const value = raw && typeof raw === 'object' && ('formula' in raw || 'sharedFormula' in raw) ? raw.result : raw;
  if (value == null) return '';
  if (value instanceof Date) return /[hs]:|:mm/i.test(cell.numFmt || '') ? '00/00/0000 00:00:00' : '00/00/0000';
  if (typeof value === 'number') {
    const fmt = String(cell.numFmt || '');
    return fmt.includes('%') ? integer.format(value * 100) + '%' : (fmt.includes('.00') ? decimal : integer).format(value);
  }
  if (typeof value === 'object') return value.text || (Array.isArray(value.richText) ? value.richText.map(x => x.text).join('') : value.error || '');
  return String(value);
}
function units(text) {
  return Array.from(String(text).normalize('NFC')).reduce((sum, char) => {
    if (/\p{Mark}/u.test(char)) return sum;
    if (/[MW@%]/.test(char)) return sum + 1.25;
    if (/[ilI.,:;! ]/.test(char)) return sum + 0.6;
    if (/[\u2E80-\u9FFF]/.test(char)) return sum + 2;
    return sum + 1;
  }, 0);
}
function lineUnits(text) { return Math.max(0, ...String(text).split(/\n/).map(units)); }
function wrappedLines(text, width) {
  const available = Math.max(1, width - 2.5);
  return String(text).split(/\n/).reduce((sum, line) => {
    let count = 1, current = 0;
    for (const word of line.split(/\s+/).filter(Boolean)) {
      const size = units(word);
      if (current && current + size + 0.6 > available) { count++; current = 0; }
      if (size > available) { count += Math.ceil(size / available) - 1; current = size % available; }
      else current += size + 0.6;
    }
    return sum + count;
  }, 0);
}
function setFont(cell, size) {
  cell.font = { ...(cell.font || {}), size };
}
function compactWorksheetLayout(sheet, { headerRows, dataRows, lastColumn, fields = {}, dateColumns = [], timeColumns = [] }) {
  const headers = [...new Set(headerRows)];
  const rows = [...new Set(dataRows)];
  const dates = new Set(dateColumns), times = new Set(timeColumns);
  const rowLines = new Map();
  for (let col = 1; col <= lastColumn; col++) {
    const column = sheet.getColumn(col);
    if (column.hidden) continue;
    const key = fields[col] || '';
    const narrow = /^(stt|shift)$/i.test(key);
    const name = /workerName/i.test(key);
    let width = dates.has(col) ? 16 : times.has(col) ? 10 : narrow ? 5 : name ? 20 : 8;
    const textCap = name ? 28 : /note/i.test(key) ? 36 : 32;
    for (const index of headers) {
      const cell = sheet.getRow(index).getCell(col);
      if (cell.isMerged) continue; // merged group headings span multiple columns
      const label = displayed(cell);
      if (!label) continue;
      setFont(cell, FONT_HEADER);
      cell.alignment = { ...(cell.alignment || {}), wrapText: true, shrinkToFit: false };
      for (const word of label.split(/\s+/)) width = Math.max(width, Math.min(18, units(word) + 3));
    }
    for (const index of rows) {
      const cell = sheet.getRow(index).getCell(col);
      if (cell.isMerged) continue;
      const raw = cell.value;
      const value = raw && typeof raw === 'object' && ('formula' in raw || 'sharedFormula' in raw) ? raw.result : raw;
      const text = displayed(cell);
      if (raw == null && !cell.hasStyle) continue;
      setFont(cell, FONT_DATA);
      const numeric = typeof value === 'number' || value instanceof Date || (raw && typeof raw === 'object' && ('formula' in raw || 'sharedFormula' in raw));
      const desired = (numeric ? Math.max(lineUnits(text), ...text.split(/\n/).map(line => line.length)) : lineUnits(text)) + 4;
      width = Math.max(width, numeric ? Math.max(desired, value == null ? 16 : 0) : Math.min(textCap, desired));
      cell.alignment = { ...(cell.alignment || {}), wrapText: !numeric, shrinkToFit: false };
    }
    column.width = Math.min(HARD_MAX, Math.ceil(width));
    for (const index of [...headers, ...rows]) {
      const cell = sheet.getRow(index).getCell(col);
      if (cell.isMerged || !cell.alignment?.wrapText) continue;
      rowLines.set(index, Math.max(rowLines.get(index) || 1, wrappedLines(displayed(cell), column.width)));
    }
  }
  for (const index of headers) {
    const row = sheet.getRow(index);
    // Do not decrease complex original merged-header heights.
    row.height = Math.max(row.height || 0, Math.min(409, (rowLines.get(index) || 1) * 15 + 5));
  }
  for (const index of rows) {
    const row = sheet.getRow(index);
    row.height = Math.min(409, Math.max(17, (rowLines.get(index) || 1) * 14 + 3));
  }
  sheet.views = (sheet.views?.length ? sheet.views : [{}]).map(view => ({
    ...view, zoomScale: ZOOM, zoomScaleNormal: 100
  }));
}
module.exports = { compactWorksheetLayout, displayed, units, FONT_DATA, FONT_HEADER, ZOOM };
