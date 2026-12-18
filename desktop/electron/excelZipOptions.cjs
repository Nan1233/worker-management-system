'use strict';
// ExcelJS 4.4 document writer uses JSZip; streaming writer uses Archiver.
// Opt-in only until speed, size and workbook parity are measured.
function compressionLevel() {
  const raw = typeof process === 'undefined' ? undefined : process.env?.KTC_EXCEL_ZIP_LEVEL;
  if (typeof raw !== 'string' || !/^[1-9]$/.test(raw)) return null;
  return Number(raw);
}
function documentZipOptions() {
  const level = compressionLevel();
  return level === null ? {} : { zip: { compression: 'DEFLATE', compressionOptions: { level } } };
}
function streamingZipOptions() {
  const level = compressionLevel();
  return level === null ? {} : { zip: { zlib: { level } } };
}
module.exports = { documentZipOptions, streamingZipOptions };
