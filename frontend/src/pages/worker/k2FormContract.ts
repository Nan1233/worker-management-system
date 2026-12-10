import type { FormState, MachineLineState, DeductionState, NgKey } from "./processPageConfig";
export type K2NgOption = { key: NgKey; label?: string };
export function readK2Shortage(processCode: string, extra: unknown): number | null {
  if (processCode.trim().toUpperCase() !== "K2") return null;
  let data: unknown = extra;
  if (typeof data === "string") { try { data = JSON.parse(data); } catch { return null; } }
  if (!data || typeof data !== "object" || !("k2_shortage_hours" in data)) return null;
  const f = data.k2_shortage_hours;
  return typeof f === "number" && Number.isFinite(f) && f >= 0 && f <= 12 ? f : null;
}
export function projectK2SingleMachine(form: FormState, original: MachineLineState, deductions: DeductionState, selectedDeductions: string[], options: readonly K2NgOption[]): MachineLineState {
  const defects = Object.fromEntries(options.map(option => [option.key, form[option.key] || ""]));
  const ng = options.reduce((sum, option) => sum + (["TÁI ĐI CVN", "KQD"].includes(String(option.label || "").normalize("NFC").trim().toUpperCase()) ? 0 : Number(defects[option.key]) || 0), 0);
  return { ...original, machineCode: form.machineNo, productCode: form.productName, hours: form.actualHours, minutes: form.actualMinutes, deductions, selectedDeductions, okQuantity: form.ttOk, ngQuantity: String(ng), defects, selectedDefects: options.filter(option => Number(defects[option.key]) > 0).map(option => option.key), otherNgName: form.otherNgName, otherDeductionName: form.otherDeductionName };
}
export function k2EditActualHours(f: number | null, storedActual: number, legacyActual: number): number {
  return f === null ? legacyActual : storedActual;
}
