import { isXlbv, xlbvPayload } from "./xlbvFormContract";
import type { MachineOption, ProductStandardOption } from "../../services/masterDataService";
import type { ProductionReport } from "../../types/production";
import type { DeductionState, FormState, MachineLineState, OperationType } from "./processPageConfig";
import { getFullProductCode, isNoStandardLongWork, isGcAutomaticMachine } from "./productSuggestionRules";

type Option = { key?: string; id?: number; code?: string; defect_code?: string; label?: string; defect_type_id?: number; deduction_type_id?: number; defect_name?: string; deduction_name?: string };

const parseHours = (value: unknown): number => {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const normalized = String(value ?? "").trim().toLowerCase().replace(",", ".");
  if (!normalized) return 0;
  const match = normalized.match(/^(\d{1,3})\s*(?:h|g|:)\s*(\d{1,2})$/);
  if (match) {
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    return minutes >= 0 && minutes <= 59 ? hours + minutes / 60 : 0;
  }
  const hoursOnly = normalized.match(/^(\d{1,3})\s*(?:h|g)$/);
  if (hoursOnly) return Number(hoursOnly[1]) || 0;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
};

const LEGACY_DEFECT_BINDINGS: Array<[keyof FormState, string, string]> = [
  ["kqdDapLai", "KQD", "KQD"], ["kqdTuot", "KQD", "KQD"], ["voDoLong", "VO_CAO_SU", "Vỡ cao su"],
  ["xuocDoLong", "K_XUOC_CONG_GAY", "K xước cong gãy"], ["congGay", "K_XUOC_CONG_GAY", "K xước cong gãy"],
  ["xoay", "XOAY", "Cao su xoay"], ["khongDut", "CAT_KHONG_DUT", "Cắt không đứt"], ["baviaHut", "BAVIA", "Bavia"],
  ["ppcm", "PPCM", "PPCM"], ["loiCaoSu", "LCS", "Lỗi cao su"], ["ngKichThuoc", "KT_LON", "KT kích thước"], ["catLem", "CAT_LEM", "Cắt lẹm"],
];

const normalizeCode = (value: unknown) => String(value ?? "").trim().toUpperCase().replace(/\s+/g, "");

const resolveSubmittedProductCode = (
  alias: string,
  machineCode: string,
  operationType: OperationType,
  products: ProductStandardOption[],
  processCode: string,
): string => {
  const resolved = String(getFullProductCode(alias, products, processCode) || alias || "").trim();
  // AUTO suffix is a Gia công-only convention; Mài/Đo machine numbers are not GC automatic machines.
  if (String(processCode || "").trim().toUpperCase() !== "GC" || operationType !== "CUT" || !isGcAutomaticMachine(machineCode)) return resolved;
  if (!resolved) return resolved;
  const normalized = normalizeCode(resolved);
  if (normalized.endsWith("-AUTO")) return resolved;
  return `${resolved}-AUTO`;
};

export function buildProductionReportPayload(args: {
  previousFirstKqdRows?: Array<{machine_code:string;product_code:string;quantity:number}>;
  clientRequestId: string|null; processId: number; form: FormState; extraData: Record<string,string>; operationType: OperationType;
  isCutLongProcess: boolean; isCvkMode?: boolean; processCode?: string; usesAnyMachine: boolean; usesMultiMachineLines: boolean; usesSingleMachine: boolean;
  machineLines: MachineLineState[]; machineOptions: MachineOption[]; productOptions: ProductStandardOption[];
  activeNgOptions: Option[]; deductions: DeductionState; activeDeductionOptions: Option[];
}): ProductionReport {
  const num=(v:unknown)=>Number(v)||0;
  const ep = [7,60003].includes(Number(args.processId)) || String(args.processCode || '').trim().toUpperCase() === 'EP';
  const requiredEpQuantity = (v:unknown):number => {
    const raw = String(v ?? '').trim();
    if (!/^\d+(?:\.0+)?$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error('Ép: phải nhập sản lượng nguyên không âm, nhập 0 nếu không có.');
    return Number(raw);
  };
  const lineQuantity = (v:unknown) => ep ? requiredEpQuantity(v) : num(v);
  const explicitK2 = String(args.processCode || (Number(args.processId) === 5 ? "K2" : "")).trim().toUpperCase() === "K2" && String(args.form.k2ShortageHours ?? "").trim() !== "";
  const k2F = explicitK2 ? Number(args.form.k2ShortageHours) : 0;
  if (explicitK2 && (!Number.isFinite(k2F) || k2F < 0 || k2F > 12)) throw new Error("Thiếu sản lượng Kiểm 2 không hợp lệ");
  const k2Ng = (items: Array<{defect_name?: string; quantity: number}>) => items.reduce((sum, item) => sum + (["TÁI ĐI CVN", "KQD"].includes(String(item.defect_name || "").normalize("NFC").trim().toUpperCase()) ? 0 : item.quantity), 0);
  const noStandardLongWork = args.isCutLongProcess && args.operationType === "LONG" && !args.usesAnyMachine && isNoStandardLongWork(args.form.productName);

  const resolvePositiveStandardOutput = (productCode: string, currentValue: unknown): number => {
    if (noStandardLongWork && isNoStandardLongWork(productCode)) return 0;
    const current = Number(currentValue);
    if (Number.isFinite(current) && current > 0) return current;
    const normalizedProduct = getFullProductCode(productCode, args.productOptions, args.processCode).toUpperCase();
    if (!normalizedProduct) return 0;
    const candidates = args.productOptions
      .filter((row) => String(row?.product_code || "").trim().toUpperCase() === normalizedProduct)
      .map((row) => Number(row?.standard_output)).filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => b - a);
    return candidates[0] ?? 0;
  };

  const defectForOption = (option?: Option, quantity = 0) => ({
    defect_type_id:Number(option?.id || option?.defect_type_id || 0)||undefined,
    defect_code:String(option?.code || option?.defect_code || ""), defect_name:String(option?.label || option?.defect_name || ""), quantity:num(quantity)
  });
  const normalizeDefectIdentity = (code:string, name:string) => {
    const normalizedCode=String(code||"").trim().toUpperCase();
    if (normalizedCode === "CAO_SU_XOAY") return "XOAY";
    return normalizedCode || String(name||"").trim().toUpperCase();
  };

  const formDefects=args.activeNgOptions.map(o=>({ key:String(o.key||""), id:Number(o.id||o.defect_type_id||0)||undefined,
    code:String(o.code||o.defect_code||""), label:String(o.label||o.defect_name||"") })).filter(o=>o.key)
    .map(o=>({ defect_type_id:o.key === "__otherNg" ? undefined : o.id, defect_code:o.key === "__otherNg" ? "" : o.code, defect_name:o.key === "__otherNg" ? String(args.form.otherNgName || "").trim() : o.label, custom_other:o.key === "__otherNg", quantity:num(args.form[o.key]) })).filter(x=>x.quantity>0);

  // Kiểm 1/2 use their own process-scoped defect catalogue, not GC legacy fields.
  const isInspectionProcess = [4, 5].includes(Number(args.processId)) || ["K1", "K2"].includes(String(args.processCode || args.extraData?.process_code || "").trim().toUpperCase());
  for (const [field, code, name] of (isInspectionProcess ? [] : LEGACY_DEFECT_BINDINGS)) {
    const quantity=num(args.form[String(field)]); if (quantity<=0) continue;
    const identity=normalizeDefectIdentity(code,name); const existing=formDefects.find(item=>normalizeDefectIdentity(item.defect_code,item.defect_name)===identity); if (existing) continue;
    const master=args.activeNgOptions.find(o=>normalizeDefectIdentity(String(o.code||o.defect_code||""),String(o.label||o.defect_name||""))===identity);
    formDefects.push({ defect_type_id:Number(master?.id||master?.defect_type_id||0)||undefined, defect_code:String(master?.code||master?.defect_code||code), defect_name:String(master?.label||master?.defect_name||name), custom_other:false, quantity });
  }

  const lines=args.machineLines.filter(l=>l.machineCode.trim()||l.productCode.trim()||(String(args.processCode || "").trim().toUpperCase() === "CAN" && String(l.materialCode || "").trim())).map(l=>{
    const defectKeys = new Set<string>([...(l.selectedDefects || []).map(String), ...Object.keys(l.defects || {}).filter((key) => num(l.defects[key]) > 0)]);
    if (ep) {
      for (const [key,value] of Object.entries(l.defects || {})) {
        if (String(value ?? '').trim() !== '' || defectKeys.has(key)) requiredEpQuantity(value);
      }
      for (const key of defectKeys) requiredEpQuantity(l.defects[key]);
    }
    if (ep && String(l.actualQuantity ?? '').trim() !== '' && requiredEpQuantity(l.actualQuantity) !== requiredEpQuantity(l.okQuantity)+requiredEpQuantity(l.ngQuantity)) throw new Error('Ép: KQSX phải bằng OK + NG.');
    const lineDefects = [...defectKeys].map((key) => {
      const option = args.activeNgOptions.find(o => String(o.key) === key || String(o.code || o.defect_code || "").trim().toUpperCase() === key.trim().toUpperCase() || String(o.id || o.defect_type_id || "") === key);
      return key === "__otherNg" ? { defect_type_id: undefined, defect_code: "", defect_name: String(l.otherNgName || "").trim(), custom_other: true, quantity:num(l.defects[key]) } : defectForOption(option, num(l.defects[key]));
    }).filter(x=>x.quantity>0);
    const lineDeductions = args.activeDeductionOptions.map(o=>({ deduction_type_id:o.key === "__otherDeduction" ? undefined : Number(o.id||o.deduction_type_id||0)||undefined, deduction_code:o.key === "__otherDeduction" ? "" : String(o.code||""), deduction_name:o.key === "__otherDeduction" ? String(l.otherDeductionName || "").trim() : String(o.label||o.deduction_name||o.key||""), custom_other:o.key === "__otherDeduction", hours:num(l.deductions?.[String(o.key||"")])/60 })).filter(x=>x.hours>0);
    const lineDeductionHours = lineDeductions.reduce((sum,item)=>sum+num(item.hours),0);
    const fullProductCode = resolveSubmittedProductCode(l.productCode, l.machineCode, args.operationType, args.productOptions, args.processCode || "");
    // Worker chỉ nhập thời gian chạy thực tế (actual_time_hours); "Tổng thời gian"
    // (machine_time_hours, giữ nguyên ý nghĩa "gross" cho kế toán giờ máy phía sau)
    // luôn được tự tính = thực tế + trừ giờ, không nhận input tổng trực tiếp từ Worker.
    // Backend tính lại machine_time_hours từ actual_time_hours + deduction_time_hours,
    // không tin tưởng giá trị client gửi lên.
    const lineActualTimeHours = num(l.hours)+num(l.minutes)/60;
    const isGc = String(args.processCode || '').trim().toUpperCase() === 'GC';
    const isCan = ['CAN','EP'].includes(String(args.processCode || '').trim().toUpperCase());
    const shiftDate = String(args.form.workDate || '').slice(0, 10);
    const toStamp = (time: string, nextDay = false) => {
      if ((!isGc && !isCan) || !/^\d{4}-\d{2}-\d{2}$/.test(shiftDate) || !/^\d{2}:\d{2}$/.test(time || '')) return null;
      const [year, month, day] = shiftDate.split('-').map(Number);
      const date = new Date(Date.UTC(year, month - 1, day + (nextDay ? 1 : 0)));
      const dayKey = `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}-${String(date.getUTCDate()).padStart(2,'0')}`;
      return `${dayKey} ${time}:00`;
    };
    const endNextDay = (isGc || isCan) && l.participationEnd <= l.participationStart;
    const canInterval = isCan ? buildCanParticipationPayload(shiftDate,l.participationStart,l.participationEnd) : null;
    if (isCan && (String(l.participationStart ?? '').trim() || String(l.participationEnd ?? '').trim()) && !canInterval?.participation_start_at) {
      throw new Error('Cán: khoảng tham gia không hợp lệ');
    }
    return {
      ...(explicitK2 && l.id != null ? { id: l.id } : {}),
      ...(explicitK2 && l.machineEventId != null ? { machine_event_id: l.machineEventId } : {}),
      machine_code:l.machineCode.trim(), product_code:fullProductCode,
      participation_start_at: canInterval ? canInterval.participation_start_at : toStamp(l.participationStart), participation_end_at: canInterval ? canInterval.participation_end_at : toStamp(l.participationEnd, endNextDay),
      actual_time_hours:lineActualTimeHours, machine_time_hours:lineActualTimeHours+lineDeductionHours, adjustment_minutes:lineDeductionHours*60, adjustment_count:num(l.adjustmentCount),
      deduction_time_hours:lineDeductionHours, deductions:lineDeductions,
      ok_quantity:lineQuantity(l.okQuantity), ng_quantity:lineQuantity(l.ngQuantity),
            ...(String(args.processCode || "").trim().toUpperCase() === "MAI" ? { actual_quantity: num(l.okQuantity) + num(l.ngQuantity) } : {}),
      standard_output:resolvePositiveStandardOutput(l.productCode, l.standardOutputPerHour),
      standard_time_seconds:l.standardTimeSeconds, standard_source:l.standardSource, defects:lineDefects
    };
  });

  let defects = formDefects;
  // DO submits one report per run. Its parent NG details must match that run,
  // not the aggregate form shared by all runs.
  const isDoRun = String(args.processCode || args.extraData?.process_code || "").trim().toUpperCase() === "DO" && lines.length === 1;

  const canQuantity = String(args.processCode || '').trim().toUpperCase() === 'CAN';
  const workerNg = Math.max(0, canQuantity ? num(args.form.ttNg) : Math.trunc(num(args.form.ttNg)));
  const formDefectTotal = formDefects.reduce((sum, item) => sum + Math.max(0, canQuantity ? num(item.quantity) : Math.trunc(num(item.quantity))), 0);
  if (!ep && !explicitK2 && !isDoRun && String(args.processCode || args.extraData?.process_code || "").trim().toUpperCase() !== "DO" && (args.usesMultiMachineLines || args.usesSingleMachine) && workerNg > 0 && formDefects.length === 1 && formDefectTotal !== workerNg) {
    defects = [{ ...formDefects[0], quantity: workerNg }];
  }

  if (!isDoRun && args.usesSingleMachine && !args.usesMultiMachineLines && args.form.machineNo.trim()) {
    const selectedMachineLine = lines.find((line) =>
      String(line.machine_code || "").trim().toUpperCase() === args.form.machineNo.trim().toUpperCase()
    );
    // Defect detail must come from the same selected machine as its OK/NG totals.
    // Never borrow defects from lines[0], which may be a stale/different machine.
    const singleLineDefects = selectedMachineLine?.defects?.length ? selectedMachineLine.defects.map((item) => ({
      defect_type_id:item.defect_type_id, defect_code:item.defect_code, defect_name:item.defect_name, custom_other:(item as { custom_other?: boolean }).custom_other === true, quantity:item.quantity
    })) : defects.map((item) => ({
      defect_type_id:item.defect_type_id, defect_code:item.defect_code, defect_name:item.defect_name, custom_other:(item as { custom_other?: boolean }).custom_other === true, quantity:item.quantity
    }));
    if ((explicitK2 || canQuantity || ep) && selectedMachineLine) {
      lines.splice(0, lines.length, selectedMachineLine);
    } else {
    const fullProductCode = resolveSubmittedProductCode(args.form.productName, args.form.machineNo, args.operationType, args.productOptions, args.processCode || "");
    // For machine reports, the selected machine line is the source of truth.
    lines.splice(0, lines.length, {
      machine_code:args.form.machineNo.trim(), product_code:fullProductCode, participation_start_at:null, participation_end_at:null, actual_time_hours:parseHours(args.form.actualTime), machine_time_hours:parseHours(args.form.actualTime), adjustment_minutes:0,
      adjustment_count:num(args.form.adjustmentCount), deduction_time_hours:0, deductions:[],
      ok_quantity:selectedMachineLine ? lineQuantity(selectedMachineLine.ok_quantity) : lineQuantity(args.form.ttOk),
      ng_quantity:selectedMachineLine ? lineQuantity(selectedMachineLine.ng_quantity) : lineQuantity(args.form.ttNg),
      standard_output:resolvePositiveStandardOutput(args.form.productName,args.form.standardOutput), standard_time_seconds:null, standard_source:"DEFAULT", defects:singleLineDefects,
    });
    }
  }

  if (isDoRun) {
    defects = lines.flatMap((line) => line.defects).map((item) => ({
      defect_type_id: item.defect_type_id,
      defect_code: item.defect_code,
      defect_name: item.defect_name,
      custom_other: "custom_other" in item && item.custom_other === true,
      quantity: item.quantity,
    }));
  }

  const deductions=args.activeDeductionOptions.map(o=>({ deduction_type_id:o.key === "__otherDeduction" ? undefined : Number(o.id||o.deduction_type_id||0)||undefined, deduction_code:o.key === "__otherDeduction" ? "" : String(o.code||""), deduction_name:o.key === "__otherDeduction" ? String(args.form.otherDeductionName || "").trim() : String(o.label||o.deduction_name||o.key||""), custom_other:o.key === "__otherDeduction", hours:num(args.deductions[String(o.key||"")])/60 })).filter(x=>x.hours>0);
  const isMaiWithoutMachine = ["MAI", "DO", "CAN"].includes(String(args.processCode || args.extraData?.process_code || "").trim().toUpperCase())
    && lines.length > 0
    && lines.every((line) => !String(line.machine_code || "").trim());
  const hasActualMachineLine=(args.usesMultiMachineLines||args.usesSingleMachine)&&lines.some((line)=>!!line.machine_code);
  const useMachineLinesPayload=(args.usesMultiMachineLines||args.usesSingleMachine)&&hasActualMachineLine;
  const isMachineLineAccounting = useMachineLinesPayload;
  if (ep && !args.isCvkMode && !isMachineLineAccounting) throw new Error('Ép yêu cầu đúng một máy.');
  if (ep && isMachineLineAccounting) {
    if (lines.length !== 1) throw new Error('Ép yêu cầu đúng một máy.');
    const line = lines[0];
    if (line.defects.reduce((sum,item)=>sum+item.quantity,0) !== line.ng_quantity) throw new Error('Ép: tổng chi tiết NG phải bằng NG.');
  }
  // GC machine-line reports intentionally keep parent time fields at zero; their
  // machine time is validated and persisted per line. Other machine workflows
  // still need worker-level actual_time for the daily-hours cap.
  const isGcMachineLineAccounting = isMachineLineAccounting
    && String(args.processCode || args.extraData?.process_code || "").trim().toUpperCase() === "GC";
  // A parent-level deduction is only safely transferable when this is a
  // single-machine report. For multi-machine reports, assigning all parent
  // deductions to lines[0] silently misattributes time to the first machine.
  if (!isDoRun && args.usesSingleMachine && !args.usesMultiMachineLines && isMachineLineAccounting && lines.length && deductions.length) {
    const hasLineDeductions = lines.some((line) => Array.isArray(line.deductions) && line.deductions.length);
    if (!hasLineDeductions) {
      const machineDeductionHours = deductions.reduce((sum, item) => sum + num(item.hours), 0);
      const lineActualHours = num((lines[0] as { actual_time_hours?: number }).actual_time_hours ?? lines[0].machine_time_hours);
      lines[0] = {
        ...lines[0],
        actual_time_hours: lineActualHours,
        machine_time_hours: lineActualHours + (explicitK2 ? k2F : machineDeductionHours),
        deduction_time_hours: machineDeductionHours,
        deductions: deductions.map((item) => ({ ...item })),
        adjustment_minutes: machineDeductionHours * 60
      };
    }
  }
  if (explicitK2 && isMachineLineAccounting && lines.length === 1) {
    lines[0] = { ...lines[0], machine_time_hours: lines[0].actual_time_hours + k2F, ng_quantity: k2Ng(lines[0].defects) };
  }
  const maiNoMachineOk = isMaiWithoutMachine ? lines.reduce((sum, line) => sum + num(line.ok_quantity), 0) : 0;
  const maiNoMachineNg = isMaiWithoutMachine ? lines.reduce((sum, line) => sum + num(line.ng_quantity), 0) : 0;
  const maiNoMachineActual = isMaiWithoutMachine ? lines.reduce((max, line) => Math.max(max, num(line.actual_time_hours)), 0) : 0;
  const maiNoMachineDeduction = isMaiWithoutMachine ? lines.reduce((sum, line) => sum + num(line.deduction_time_hours), 0) : 0;
  const maiNoMachineProducts = isMaiWithoutMachine ? [...new Set(lines.map((line) => String(line.product_code || "").trim()).filter(Boolean))].join(", ") : "";
  const maiNoMachineStandard = isMaiWithoutMachine ? lines.reduce((sum, line) => sum + num(line.standard_output), 0) : 0;
  const maiNoMachineDefects = isMaiWithoutMachine ? lines.flatMap((line) => Array.isArray(line.defects) ? line.defects : []) : [];
  const maiNoMachineDeductions = isMaiWithoutMachine ? lines.flatMap((line) => Array.isArray(line.deductions) ? line.deductions : []) : [];
  const actualOutput=noStandardLongWork ? 0 : (isMaiWithoutMachine ? (canQuantity ? (Math.round(maiNoMachineOk*100)+Math.round(maiNoMachineNg*100))/100 : maiNoMachineOk + maiNoMachineNg) : num(args.form.actualOutput));
  // Multi-machine forms do not expose a separate worker-time field. Use the
  // longest machine run as the worker's elapsed shift time (parallel machines
  // must not be added together). GC retains its dedicated machine-line-only
  // parent-time contract below.
  const machineElapsedHours = lines.reduce((max, line) => Math.max(max, num((line as { actual_time_hours?: number }).actual_time_hours)), 0);
  const derivedWorkerActualTime = args.usesMultiMachineLines && !(
    String(args.processCode || args.extraData?.process_code || "").trim().toUpperCase() === "GC"
  ) ? machineElapsedHours : parseHours(args.form.actualTime);
  // Keep the worker-level gross/deduction totals for non-GC machine workflows without
  // assigning a parent-level deduction to an arbitrary machine line. GC continues
  // to zero these parent fields in the final payload below.
  const workerDeductionTime = parseHours(args.form.deductionTime);
  const actualTime=explicitK2 && isMachineLineAccounting ? lines[0].actual_time_hours : derivedWorkerActualTime, deductionTime=explicitK2 && isMachineLineAccounting ? lines[0].deduction_time_hours : workerDeductionTime, totalTime=explicitK2 ? actualTime + k2F : args.usesMultiMachineLines ? derivedWorkerActualTime + workerDeductionTime : parseHours(args.form.totalTime);
  const normalizedMachine = String(args.form.machineNo || lines[0]?.machine_code || "").trim().toUpperCase();
  const automaticCutMachines = new Set<string>(["C5", "C6", "C7", "C11"]);
  const executionMethod = String(args.processCode || "").trim().toUpperCase() === "DO" ? (isMaiWithoutMachine ? "MANUAL" : (useMachineLinesPayload ? "MACHINE" : "MANUAL")) : args.operationType === "CUT" ? (automaticCutMachines.has(normalizedMachine) ? "AUTO" : "NON_AUTO") : ((args.form.executionMethod === "MANUAL" || args.form.executionMethod === "MACHINE") ? args.form.executionMethod : (args.usesAnyMachine ? "MACHINE" : "MANUAL"));
  const cvkWorkType = String(args.form.workType || args.extraData?.work_type || "").trim();
  const normalizeWorkTypeCode = (value: string) => String(value || "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const noStandardWorkType = new Set(["XUATNHAP", "KTCD", "TAIPP"]).has(normalizeWorkTypeCode(cvkWorkType));
  const isDedicatedCvkProcess = Number(args.processId) === 30002 || Number(args.processId) === 60006;
  // In a parent process (e.g. GC/Cắt-Lồng), "Công việc khác" is a work type,
  // not a separate process. Treat explicit non-product work types as such even
  // if the UI mode flag is stale/missing; otherwise standard_output=0 is rejected.
  const isNonProductWorkWithinProcess = !isDedicatedCvkProcess && (Boolean(args.isCvkMode) || noStandardWorkType);
  const isCvk = isDedicatedCvkProcess;
  const effectiveProcessId = isCvk ? 30002 : args.processId;
  const submittedMachineNo = isCvk || isNonProductWorkWithinProcess || isMaiWithoutMachine ? null : (useMachineLinesPayload ? lines.map(l=>l.machine_code).join(", ") : args.form.machineNo);
  const submittedProductName = isCvk || isNonProductWorkWithinProcess ? "" : (isMaiWithoutMachine ? maiNoMachineProducts : (useMachineLinesPayload ? [...new Set(lines.map(l=>l.product_code).filter(Boolean))].join(", ") : resolveSubmittedProductCode(args.form.productName, args.form.machineNo, args.operationType, args.productOptions, args.processCode || "")));
  const submittedOperationMode = isCvk || isNonProductWorkWithinProcess || isMaiWithoutMachine ? "MANUAL" : (useMachineLinesPayload ? "MACHINE" : (args.usesAnyMachine&&!args.isCutLongProcess ? "MACHINE" : "MANUAL"));

  // First-pass KQD is an observation, never a defect or an addition to final OK.
  const firstKqdRows: Array<{machine_code:string; product_code:string; quantity:number}> = [];
  const addFirstKqd = (value: string | undefined, machine: string, product: string) => {
    const enabled = args.productOptions.some(row => String(row.product_code).trim().toUpperCase() === product.trim().toUpperCase() && Number(row.gc_kqd_first_enabled) === 1);
    if (!enabled) {
      const old = args.previousFirstKqdRows?.find(row => row.machine_code.trim().toUpperCase() === machine.trim().toUpperCase() && row.product_code.trim().toUpperCase() === product.trim().toUpperCase());
      if (old) firstKqdRows.push(old);
      return;
    }
    if (value == null || value.trim() === "") return;
    const quantity = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(quantity) || quantity > 100000000 || !product.trim()) {
      throw new Error("KQD lần 1 phải là số nguyên không âm và có mã sản phẩm");
    }
    firstKqdRows.push({ machine_code: machine.trim(), product_code: product.trim(), quantity });
  };
  if (String(args.processCode || "").trim().toUpperCase() === "GC" && args.operationType === "LONG" && !isCvk && !isNonProductWorkWithinProcess && !noStandardLongWork) {
    if (useMachineLinesPayload) {
      for (const line of args.machineLines) {
        if (!line.machineCode.trim() && !line.productCode.trim()) continue;
        addFirstKqd(line.kqdFirst, line.machineCode, resolveSubmittedProductCode(line.productCode, line.machineCode, args.operationType, args.productOptions, args.processCode || ""));
      }
    } else {
      addFirstKqd(args.form.kqdFirst, "", submittedProductName);
    }
  }

  return {
    process_id: effectiveProcessId, process_code: isDedicatedCvkProcess ? "CVK" : args.processCode, work_date:args.form.workDate, shift:args.form.shift,
    machine_no:submittedMachineNo,
    product_name:submittedProductName,
    work_type:(isCvk || isNonProductWorkWithinProcess) ? cvkWorkType : undefined,
    operation_type:isNonProductWorkWithinProcess ? null : args.operationType, operation_mode:submittedOperationMode,
    // Parent time fields represent worker time for non-GC machine workflows.
    // GC machine reports intentionally store time only in machine_lines.
    total_time:isGcMachineLineAccounting ? 0 : (isMaiWithoutMachine ? maiNoMachineActual + maiNoMachineDeduction : totalTime),
    actual_time:isGcMachineLineAccounting ? 0 : (isMaiWithoutMachine ? maiNoMachineActual : actualTime),
    deduction_time:isGcMachineLineAccounting ? 0 : (isMaiWithoutMachine ? maiNoMachineDeduction : deductionTime),
    standard_output:(isCvk || isNonProductWorkWithinProcess || noStandardLongWork) ? 0 : (isMaiWithoutMachine ? maiNoMachineStandard : (useMachineLinesPayload?lines.reduce((sum,l)=>sum+num(l.standard_output),0):resolvePositiveStandardOutput(args.form.productName,args.form.standardOutput))),
    actual_output:(isCvk || isNonProductWorkWithinProcess || (isMachineLineAccounting && !isMaiWithoutMachine)) ? 0 : (explicitK2 ? num(args.form.ttOk) + k2Ng(defects) : actualOutput), tt_ok:(isCvk || isNonProductWorkWithinProcess || noStandardLongWork || (isMachineLineAccounting && !isMaiWithoutMachine)) ? 0 : (isMaiWithoutMachine ? maiNoMachineOk : num(args.form.ttOk)), tt_ng:(isCvk || isNonProductWorkWithinProcess || noStandardLongWork || (isMachineLineAccounting && !isMaiWithoutMachine)) ? 0 : (isMaiWithoutMachine ? maiNoMachineNg : explicitK2 ? k2Ng(defects) : num(args.form.ttNg)),
    kqd_dap_lai:(isCvk || isNonProductWorkWithinProcess) ? 0 : num(args.form.kqdDapLai), kqd_tuot:(isCvk || isNonProductWorkWithinProcess) ? 0 : num(args.form.kqdTuot), vo_do_long:(isCvk || isNonProductWorkWithinProcess) ? 0 : num(args.form.voDoLong), xuoc_do_long:(isCvk || isNonProductWorkWithinProcess) ? 0 : num(args.form.xuocDoLong), cong_gay:(isCvk || isNonProductWorkWithinProcess) ? 0 : num(args.form.congGay), xoay:(isCvk || isNonProductWorkWithinProcess) ? 0 : num(args.form.xoay), khong_dut:(isCvk || isNonProductWorkWithinProcess) ? 0 : num(args.form.khongDut), bavia_hut:(isCvk || isNonProductWorkWithinProcess) ? 0 : num(args.form.baviaHut), ppcm:(isCvk || isNonProductWorkWithinProcess) ? 0 : num(args.form.ppcm), loi_cao_su:(isCvk || isNonProductWorkWithinProcess) ? 0 : num(args.form.loiCaoSu), ng_kich_thuoc:(isCvk || isNonProductWorkWithinProcess) ? 0 : num(args.form.ngKichThuoc), cat_lem:(isCvk || isNonProductWorkWithinProcess) ? 0 : num(args.form.catLem),
    note:args.form.note||"", extra_data:{...args.extraData, ...(isXlbv(args.processCode,args.processId) ? xlbvPayload(args.form) : {}), ...(firstKqdRows.length || args.previousFirstKqdRows?.length ? { gc_kqd_first_v1: firstKqdRows } : {}), ...(explicitK2 ? { k2_shortage_hours: k2F } : {}), ...(isCvk && cvkWorkType ? { work_type: cvkWorkType, non_product_work: true, process_code: "CVK" } : {}), ...(isNonProductWorkWithinProcess ? { work_type: cvkWorkType || "CÔNG VIỆC KHÁC", non_product_work: true, parent_process_id: effectiveProcessId, process_code: args.processCode || args.extraData?.process_code } : {}), ...(Number(args.processId) === 4 ? { k1_deduction_work: String(args.form.k1DeductionWork || "").trim(), deduction_work: String(args.form.k1DeductionWork || "").trim() } : {}), adjustment_count:num(args.form.adjustmentCount), execution_method:executionMethod}, defects:(isCvk || isNonProductWorkWithinProcess || noStandardLongWork) ? [] : (isMaiWithoutMachine ? maiNoMachineDefects : defects), deductions:isMachineLineAccounting && !isMaiWithoutMachine ? [] : (isMaiWithoutMachine ? maiNoMachineDeductions : deductions), machine_lines:(isCvk || isNonProductWorkWithinProcess || isMaiWithoutMachine) ? [] : (useMachineLinesPayload?lines:[]), client_request_id:args.clientRequestId||undefined
  } as ProductionReport;
}

/**
 * MAI may contain product runs done on a machine and product runs done by hand
 * in the same form. They are separate production reports, not partially-filled
 * machine lines in one MACHINE report.
 */
export function buildProductionReportPayloads(args: Parameters<typeof buildProductionReportPayload>[0]): ProductionReport[] {
  const processCode = String(args.processCode || args.extraData?.process_code || "").trim().toUpperCase();
  const isMai = processCode === "MAI";
  const isDo = processCode === "DO" || processCode === "CAN";
  const completedLines = args.machineLines.filter((line) => line.machineCode.trim() || line.productCode.trim() || (processCode === "CAN" && String(line.materialCode || "").trim()));
  if (processCode === "DO") {
    // Each product run has its own related grinding machine. Persist it in the
    // report's existing extra_data field so the association survives approval,
    // editing, and export even when several products are entered together.
    const requestId = String(args.clientRequestId || "").trim();
    return completedLines.map((line, index) => buildProductionReportPayload({
      ...args,
      clientRequestId: requestId ? `${requestId}-D${index + 1}` : null,
      extraData: {
        ...args.extraData,
        grinding_machine_no: String(line.grindingMachineNo || "").trim(),
      },
      machineLines: [line],
      ...(line.machineCode.trim() ? {} : {
        usesAnyMachine: false,
        usesMultiMachineLines: false,
        usesSingleMachine: false,
      }),
    }));
  }
  if (processCode === "CAN") {
    const requestId = String(args.clientRequestId || "").trim();
    return completedLines.map((line, index) => buildProductionReportPayload({
      ...args,
      clientRequestId: requestId ? `${requestId}-C${index + 1}` : null,
      extraData: { ...args.extraData, material_code: String(line.materialCode || "").trim() },
      machineLines: [line],
      ...(line.machineCode.trim() ? {} : { usesAnyMachine: false, usesMultiMachineLines: false, usesSingleMachine: false }),
    }));
  }
  const machineLines = completedLines.filter((line) => Boolean(line.machineCode.trim()));
  const manualLines = completedLines.filter((line) => !line.machineCode.trim() && Boolean(line.productCode.trim()));

  if (!isMai && !isDo) return [buildProductionReportPayload(args)];
  if (isMai && manualLines.length === 0) {
    return [buildProductionReportPayload(args)];
  }
  // DO: a blank machine is valid. Never collapse multiple product-only lines
  // into one parent report, otherwise only one job is saved.
  const baseRequestId = String(args.clientRequestId || "").trim();
  const payloads: ProductionReport[] = [];
  if (machineLines.length) {
    payloads.push(buildProductionReportPayload({
      ...args,
      clientRequestId: baseRequestId ? `${baseRequestId}-M` : null,
      machineLines,
    }));
  }
  if (isDo) {
    manualLines.forEach((line, index) => {
      payloads.push(buildProductionReportPayload({
        ...args,
        clientRequestId: baseRequestId ? `${baseRequestId}-H${index + 1}` : null,
        machineLines: [line],
        usesAnyMachine: false,
        usesMultiMachineLines: false,
        usesSingleMachine: false,
      }));
    });
  } else if (manualLines.length) {
    // Preserve one product, hourly standard and time snapshot per manual MAI run.
    manualLines.forEach((line, index) => {
      payloads.push(buildProductionReportPayload({
        ...args,
        clientRequestId: baseRequestId ? `${baseRequestId}-H${index + 1}` : null,
        machineLines: [line],
        usesAnyMachine: false,
        usesMultiMachineLines: false,
        usesSingleMachine: false,
      }));
    });
  }
  return payloads.length ? payloads : [buildProductionReportPayload(args)];
}


// DATETIME wall-clock values must not be converted through the browser timezone.
export function restoreCanParticipationTime(value: unknown): string {
  const match = typeof value === 'string' ? /^\d{4}-\d{2}-\d{2}[ T]((?:[01]\d|2[0-3]):[0-5]\d):[0-5]\d(?:\.\d{1,3})?Z?$/.exec(value.trim()) : null;
  return match ? match[1] : '';
}
export function buildCanParticipationPayload(workDate: string, start: string, end: string) {
  const empty = {participation_start_at:null,participation_end_at:null};
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate) || !clock.test(start || '') || !clock.test(end || '') || start === end) return empty;
  const day = Date.parse(workDate+'T00:00:00Z');
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0,10)!==workDate) return empty;
  const startMs=Date.parse(workDate+'T'+start+':00Z');
  const endMs=Date.parse(workDate+'T'+end+':00Z')+(end<start?86400000:0);
  if (endMs-startMs>43200000 || endMs<=startMs) return empty;
  return {participation_start_at:workDate+' '+start+':00',participation_end_at:new Date(endMs).toISOString().slice(0,19).replace('T',' ')};
}
