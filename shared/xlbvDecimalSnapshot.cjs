'use strict';
// Match the canonical DECIMAL columns of both temporary and approved reports.
// Normalize before the SQL write and before constructing xlbv_mapping_v1.
const scales = Object.freeze({ actual_time: 4, standard_output: 6, training_percent_snapshot: 2 });
function sqlDecimal(value, digits) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(digits) || digits < 0 || digits > 12) return NaN;
  // Expand scientific notation without binary scaling or toFixed truncation.
  const raw = String(value).trim();
  const match = raw.match(/^([+-]?)(\\d+)(?:\\.(\\d*))?(?:[eE]([+-]?\\d+))?$/);
  if (!match) return NaN;
  const negative = match[1] === '-';
  const exp = Number(match[4] || 0);
  if (!Number.isSafeInteger(exp) || Math.abs(exp) > 100) return NaN;
  const digitsText = match[2] + (match[3] || '');
  const decimalPos = match[2].length + exp;
  const integer = decimalPos <= 0 ? '0' : digitsText.slice(0, decimalPos).padEnd(decimalPos, '0');
  const fraction = decimalPos < 0
    ? '0'.repeat(-decimalPos) + digitsText
    : digitsText.slice(Math.max(0, decimalPos));
  const padded = fraction.padEnd(digits + 1, '0');
  const unit = 10n ** BigInt(digits);
  const base = BigInt(integer) * unit + BigInt(digits ? padded.slice(0, digits) : '0');
  const rounded = base + (padded[digits] >= '5' ? 1n : 0n);
  const result = Number(rounded) / Number(unit) * (negative ? -1 : 1);
  return Number.isFinite(result) ? result : NaN;
}
function canonicalXlbvDecimals(row) {
  const result = Object.fromEntries(Object.entries(scales).map(([key, digits]) =>
    [key, sqlDecimal(row[key], digits)]));
  for (const [key, digits] of Object.entries(scales)) {
    const value = result[key];
    const maxIntegerDigits = key === 'actual_time' ? 8 : key === 'standard_output' ? 12 : 5;
    if (value === null || !Number.isFinite(value) || Math.abs(value) >= 10 ** maxIntegerDigits) {
      const error = new Error('XLBV decimal snapshot is missing or outside SQL DECIMAL range: ' + key);
      error.status = 422; error.code = 'INVALID_XLBV_DECIMAL_SNAPSHOT'; error.isPublic = true;
      throw error;
    }
  }
  return result;
}
module.exports = { canonicalXlbvDecimals, sqlDecimal };
