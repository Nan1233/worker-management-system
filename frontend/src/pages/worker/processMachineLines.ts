import type { MachineLineState } from "./processPageConfig";

type NgOption = { key?: string; code?: string | null; id?: number };

export function aggregateMachineLines(lines: MachineLineState[], activeNgOptions: NgOption[] = [], processCode = "") {
  const can = processCode.trim().toUpperCase() === "CAN";
  const units = (value: unknown) => can ? Math.round((Number(value) || 0) * 100) : Number(value) || 0;
  const defects: Record<string, number> = {};
  const selected = new Set<string>();
  let firstProductCode = "";
  const result = lines.reduce((a, l) => {
    const hours = Math.max(0, Number(l.hours) || 0) + Math.max(0, Number(l.minutes) || 0) / 60;
    const ok = units(l.okQuantity);
    const ng = units(l.ngQuantity);
    a.totalMachineHours += hours;
    a.totalOk += ok;
    a.totalNg += ng;
    a.totalCounted += ok + ng;
    a.totalMaximum += (Number(l.standardOutputPerHour) || 0) * hours;
    if (!firstProductCode) firstProductCode = String(l.productCode || "");
    for (const key of Array.isArray(l.selectedDefects) ? l.selectedDefects : []) selected.add(String(key));
    const lineDefects = l.defects || {};
    for (const option of activeNgOptions) {
      const key = String(option.key || option.code || "");
      if (key) defects[key] = (defects[key] || 0) + units(lineDefects[key]);
    }
    return a;
  }, { totalMachineHours: 0, totalOk: 0, totalNg: 0, totalCounted: 0, totalMaximum: 0 });
  if (can) {
    result.totalOk /= 100;
    result.totalNg /= 100;
    result.totalCounted /= 100;
    for (const key of Object.keys(defects)) defects[key] /= 100;
  }
  return { ...result, selectedNg: [...selected], firstProductCode, totalStandardOutput: result.totalMaximum, defects };
}

export const getMachineNgTotal = (line: MachineLineState): number => Number(line.ngQuantity) || 0;

/** Current report-line limits; machine assignment rules are enforced separately.
 * MAI supports multiple machine/product runs; DO, CAN and EP are single-machine.
 */
export const FIXED_MACHINE_REPORT_LINE_LIMITS: Readonly<Record<string, number>> = Object.freeze({
  EP: 1, CAN: 1, MAI: 10, DO: 1, K1: 1, K2: 1,
});
export const DEFAULT_MACHINE_REPORT_LINE_LIMIT = 4;

export function getMaxMachineCount(
  processCodeOrLines: string | MachineLineState[],
  linesOrMax?: MachineLineState[] | number,
  machineOptions?: unknown[],
): number {
  const processCode = Array.isArray(processCodeOrLines)
    ? "" : String(processCodeOrLines || "").trim().toUpperCase();
  const lines = Array.isArray(processCodeOrLines)
    ? processCodeOrLines : (Array.isArray(linesOrMax) ? linesOrMax : []);
  const fixedLimit = FIXED_MACHINE_REPORT_LINE_LIMITS[processCode];
  if (fixedLimit !== undefined) return fixedLimit;
  const optionCount = Array.isArray(machineOptions) ? machineOptions.length : 0;
  return Math.min(DEFAULT_MACHINE_REPORT_LINE_LIMIT, Math.max(lines.length, optionCount, 1));
}

const sumMachineDefects = (defects: Record<string, string>, processCode = ""): number =>
  processCode === "CAN" ? Object.values(defects).reduce((sum,value)=>sum+(/^\d+(?:\.\d{1,2})?$/.test(value)?Math.round(Number(value)*100):0),0)/100
    : Object.values(defects).reduce((sum, value) => sum + Math.max(0, Math.trunc(Number(value) || 0)), 0);

export function toggleMachineDefectLine(line: MachineLineState, key: string, checked?: boolean, processCode = ""): MachineLineState {
  const selected = new Set(line.selectedDefects || []);
  const nextChecked = checked === undefined ? !selected.has(key) : checked;
  const defects = { ...(line.defects || {}) };
  if (nextChecked) selected.add(key); else { selected.delete(key); delete defects[key]; }
  const ngQuantity = sumMachineDefects(defects, processCode);
  return { ...line, selectedDefects: Array.from(selected), defects, ngQuantity: String(ngQuantity) };
}

export function updateMachineDefectLine(line: MachineLineState, key: string, value: string, processCode = ""): MachineLineState {
  const defects = { ...(line.defects || {}), [key]: processCode === "CAN" ? value : value.replace(/\D/g, "") };
  const ngQuantity = sumMachineDefects(defects, processCode);
  return { ...line, defects, ngQuantity: String(ngQuantity) };
}

// Per-machine adjustment fields are handled by the worker form.
