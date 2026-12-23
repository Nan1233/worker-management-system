'use strict';

// Physical-machine deduction precedence is intentionally a maximum, not a sum.
// Worker-level deduction fields must never be used here.
const calculateMachineLineDeductionHours = ({ line, lineDeductions, legacyMachineDeductionTime = 0 }) => {
  // Optional absent deduction fields mean no deduction. Explicit invalid
  // values must not silently become zero and inflate physical net hours.
  const valid = value => value == null || value === '' ? 0
    : Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
  const parts = [valid(line.deduction_time_hours), valid(line.adjustment_minutes),
    valid(legacyMachineDeductionTime),
    ...(Array.isArray(lineDeductions) ? lineDeductions.map(item => valid(item?.hours)) : [null])];
  if (parts.some(value => value === null)) return null;
  const [direct, minutes, legacy, ...details] = parts;
  // Detail entries are independent deductions: sum them before comparing
  // with the alternate stored/minute/legacy representations.
  const detailTotal = details.reduce((sum, hours) => sum + hours, 0);
  return Number.isFinite(detailTotal)
    ? Math.max(0, direct, minutes / 60, legacy, detailTotal) : null;
};

module.exports = { calculateMachineLineDeductionHours };
