import { createEmptyMachineLine, initialDeduction, type DeductionState, type MachineLineState } from "./processPageConfig";
import { restoreCanParticipationTime } from "./processReportSubmission";
import { k2EditActualHours } from "./k2FormContract";

const n = (v: unknown) => Number(v || 0);
const s = (v: unknown) => String(v ?? "");
const hm = (value: number) => {
  const minutes = Math.max(0, Math.round(n(value) * 60));
  return { hours: String(Math.floor(minutes / 60)), minutes: String(minutes % 60) };
};
const dataFromReportGrindingMachine = (report: any): string => s(report?.extra_data?.grinding_machine_no);

// Pure persisted-line projection; state ownership and effect dependencies stay in the editor.
export function hydrateWorkerEditMachineLines(report: any, sourceLines: any[], findNgKey: (item: any) => string | undefined, findDeductionKey: (item: any) => string | undefined): MachineLineState[] {
  return (Array.isArray(report?.__edit_machine_lines) ? report.__edit_machine_lines : sourceLines).map((line: any) => {
      const lineDefects = Array.isArray(line.defects) ? line.defects : [];
      const defects: Record<string, string> = {};
      const selectedDefects: string[] = [];
      lineDefects.forEach((d: any) => { const key = findNgKey(d); if (key) { defects[key] = s(d.quantity ?? 0); selectedDefects.push(key); } });
      // machine_time_hours lưu trong DB là "Tổng thời gian" (gross = thực tế + trừ).
      // Form chỉnh sửa hiển thị lại "Thời gian chạy thực tế" cho Worker, nên phải trừ
      // ngược deduction_time_hours ra trước khi đổ vào ô giờ/phút có thể chỉnh sửa.
      const rawLineDeductions = Array.isArray(line.deductions_json) ? line.deductions_json
        : Array.isArray(line.deductions) ? line.deductions
        : (() => { try { return JSON.parse(line.deductions_json || "[]"); } catch { return []; } })();
      const lineDeductions: DeductionState = { ...initialDeduction };
      const customNg = lineDefects.find((item: any) => /^CUSTOM_NG_/i.test(s(item.defect_code)));
      const customDeduction = rawLineDeductions.find((item: any) => /^CUSTOM_DED_/i.test(s(item.deduction_code)));
      const selectedLineDeductions: string[] = [];
      rawLineDeductions.forEach((d: any) => { const key = findDeductionKey(d); const minutes = d.minutes ?? d.deduction_minutes ?? n(d.hours) * 60; if (key) { (lineDeductions as any)[key] = String(Math.round(n(minutes))); selectedLineDeductions.push(key); } });
      const deductionTimeHours = n(line.deduction_time_hours);
      let actualTimeHours = Math.max(0, n(line.machine_time_hours) - deductionTimeHours);
      actualTimeHours = k2EditActualHours(report.__k2_shortage_hours ?? null, n(report.actual_time), actualTimeHours);
      const time = hm(actualTimeHours);
      return { ...createEmptyMachineLine(), kqdFirst: s((report.__gc_kqd_first_rows || []).find((row: any) => s(row.machine_code).trim().toUpperCase() === s(line.machine_code).trim().toUpperCase() && s(row.product_code).trim().toUpperCase() === s(line.product_code).trim().toUpperCase())?.quantity), id: line.id, otherNgName: s(customNg?.defect_name), otherDeductionName: s(customDeduction?.deduction_name), machineCode: s(line.machine_code), productCode: s(line.product_code), participationStart: [8,60002,7,60003].includes(Number(report.process_id)) || ["CAN","EP"].includes(String(report.process_code).toUpperCase()) ? restoreCanParticipationTime(line.participation_start_at) : s(line.participation_start_at).slice(11,16), participationEnd: [8,60002,7,60003].includes(Number(report.process_id)) || ["CAN","EP"].includes(String(report.process_code).toUpperCase()) ? restoreCanParticipationTime(line.participation_end_at) : s(line.participation_end_at).slice(11,16), grindingMachineNo: s(line.grinding_machine_no ?? dataFromReportGrindingMachine(report)), hours: time.hours, minutes: time.minutes, deductions: lineDeductions, selectedDeductions: selectedLineDeductions, adjustmentMinutes: s(line.adjustment_minutes ?? ""), adjustmentCount: s(line.adjustment_count ?? ""), okQuantity: s(line.ok_quantity ?? ""), ngQuantity: s(line.ng_quantity ?? ""), standardOutputPerHour: n(line.standard_output), standardTimeSeconds: line.standard_time_seconds ?? null, standardSource: line.standard_source || null, selectedDefects, defects, machineEventId: line.machine_event_id ?? null } as any;
  });
}
