'use strict';
// Match the canonical DECIMAL columns of both temporary and approved reports.
// Normalize before the SQL write and before constructing xlbv_mapping_v1.
const scales = Object.freeze({ actual_time: 4, standard_output: 6, training_percent_snapshot: 2 });
function sqlDecimal(value, digits) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return NaN;
  // SQL DECIMAL uses half-away-from-zero rounding for exact decimal values.
  // Convert through a decimal string rather than binary multiplication.
  const negative = n < 0;
  const [integer, fraction = ''] = Math.abs(n).toString().includes('e')
    ? Math.abs(n).toFixed(digits + 2).split('.')
    : Math.abs(n).toString().split('.');
  const padded = fraction.padEnd(digits + 1, '0');
  const base = BigInt(integer) * (10n ** BigInt(digits))
    + BigInt(digits ? padded.slice(0, digits) : '0');
  const rounded = base + (Number(padded[digits] || '0') >= 5 ? 1n : 0n);
  return Number(rounded) / (10 ** digits) * (negative ? -1 : 1);
}
function canonicalXlbvDecimals(row) {
  return Object.fromEntries(Object.entries(scales).map(([key, digits]) =>
    [key, sqlDecimal(row[key], digits)]));
}
module.exports = { canonicalXlbvDecimals, sqlDecimal };
