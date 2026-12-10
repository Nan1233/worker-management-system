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

export function approvedInspectionQuantity(line: MachineLineState, options: readonly (K2NgOption & {id?:number})[], explicitK2: boolean) {
  const defects = line.selectedDefects.map(key=>{
    const option=options.find(item=>item.key===key);
    const raw=String(line.defects[key]??"");
    if(!option?.id || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error("Chi tiết NG không hợp lệ");
    return {defect_type_id:Number(option.id),quantity:Number(raw),label:option.label};
  }).filter(d=>d.quantity>0);
  const ng=defects.reduce((sum,d)=>sum+(explicitK2&&["TÁI ĐI CVN","KQD"].includes(String(d.label??"").normalize("NFC").trim().toUpperCase())?0:d.quantity),0);
  const ok=Number(line.okQuantity);
  if(!/^\d+$/.test(line.okQuantity)||!Number.isSafeInteger(ok)||ok<0||ok+ng<=0||!Number.isSafeInteger(Number(line.id))||Number(line.id)<=0)throw new Error("Sản lượng dòng máy không hợp lệ");
  return {id:Number(line.id),ok_quantity:ok,ng_quantity:ng,actual_quantity:ok+ng,defects:defects.map(({defect_type_id,quantity})=>({defect_type_id,quantity}))};
}

export function approvedInspectionNg(line: MachineLineState, options: readonly K2NgOption[], explicitK2: boolean): number {
  return options.reduce((sum,option)=>sum+(explicitK2 && ["TÁI ĐI CVN","KQD"].includes(String(option.label??"").normalize("NFC").trim().toUpperCase()) ? 0 : Number(line.defects[option.key]||0)),0);
}
