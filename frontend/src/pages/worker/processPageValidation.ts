import type { MachineLineState } from "./processPageConfig";
import { DEFAULT_MACHINE_REPORT_LINE_LIMIT, getMaxMachineCount } from "./processMachineLines";

const normalizeProduct = (value: unknown): string => String(value ?? "").trim().toUpperCase();
/** Common numeric invariants for GC, MAI, DO, K1, K2, CAN, EP, XLBV and SX3.
 * Machine-row totals are validated separately so shared machines are not double counted.
 */
export function validateSharedReportNumbers(args: {
  processCode?: string;
  form: { [key:string]:string; ttOk:string; ttNg:string; actualOutput:string; standardOutput:string };
  deductions: Record<string,string>;
  activeNgOptions: Array<{ key:string }>;
  selectedNg: string[];
  selectedDeduction: string[];
  usesMachineLineAccounting: boolean;
  isCvkMode: boolean;
}): string | null {
  const {form,deductions,activeNgOptions,selectedNg,selectedDeduction,usesMachineLineAccounting,isCvkMode}=args;
  const can = String(args.processCode || '').trim().toUpperCase() === 'CAN';
  const quantityLabel = can ? 'kg không âm tối đa hai chữ số thập phân' : 'số nguyên không âm';
  const nonNegativeInteger=(value:unknown)=>{
    const raw=String(value??"").trim();
    if(!raw)return true;
    const n=Number(raw);
    return (can ? /^\d+(?:\.\d{1,2})?$/ : /^\d+(?:\.0+)?$/).test(raw) && Number.isSafeInteger(Math.round(n*(can?100:1))) && n>=0;
  };
  if(!nonNegativeInteger(form.ttOk)||!nonNegativeInteger(form.ttNg))
    return `Sản lượng OK và NG phải là ${quantityLabel}.`;
  if(!nonNegativeInteger(form.actualOutput))
    return `Tổng sản lượng phải là ${quantityLabel}.`;
  for(const option of activeNgOptions){
    const key=option.key;
    if(!nonNegativeInteger(form[key]))return `Lỗi NG (${key}) phải là ${quantityLabel}.`;
  }
  for(const key of selectedNg){
    if(!activeNgOptions.some(option=>option.key===key))return "Danh mục lỗi NG đã thay đổi. Vui lòng chọn lại loại lỗi.";
  }
  for(const key of selectedDeduction){
    if(!(key in deductions))return "Danh mục thời gian trừ đã thay đổi. Vui lòng chọn lại.";
  }
  if(!usesMachineLineAccounting){
    for(const [key,value] of Object.entries(deductions)){
      const raw=String(value??"").trim();
      if(!raw)continue;
      const n=Number(raw.replace(",","."));
      if(!Number.isFinite(n)||n<0)return `Thời gian trừ (${key}) phải là số không âm.`;
    }
  }
  if(!isCvkMode){
    const standard=Number(String(form.standardOutput??"").replace(",","."));
    if(!Number.isFinite(standard)||standard<=0)return "Định mức phải là số dương hợp lệ.";
  }
  return null;
}


export function validateMachineLines(args: {
  processCode?: string;
  k2ShortageHours?: string;
  canParticipationRequired?: boolean;
  activeNgOptions?: Array<{key:string;label?:string}>;
  machineLines: MachineLineState[];
  isMachineValid?: (code:string)=>boolean;
  isProductValid?: (machineCode:string, productCode:string)=>boolean;
  maxMachines?: number;
  allowZeroQuantity?: boolean;
}): string | null {
  // The UI keeps one empty placeholder row when the worker adds a machine
  // card. Ignore only rows that are completely untouched; a partially filled
  // row must still be validated so missing machine/product data is surfaced.
  const lines = (args.machineLines || []).filter((line) => {
    const hasText = (value: unknown) => String(value ?? "").trim().length > 0;
    const hasDefectInput = Object.values(line.defects || {}).some(hasText);
    const hasDeductionInput = Object.values(line.deductions || {}).some(hasText);
    return Boolean(
      hasText(line.machineCode)
      || hasText(line.productCode)
      || (String(args.processCode || "").trim().toUpperCase() === "CAN" && hasText(line.materialCode))
      || (['CAN','EP'].includes(String(args.processCode || '').toUpperCase()) && (hasText(line.participationStart) || hasText(line.participationEnd)))
      || hasText(line.hours)
      || hasText(line.minutes)
      || hasText(line.actualQuantity)
      || hasText(line.okQuantity)
      || hasText(line.ngQuantity)
      || hasText(line.adjustmentCount)
      || (line.selectedDefects || []).length
      || (line.selectedDeductions || []).length
      || hasDefectInput
      || hasDeductionInput
    );
  });
  if (!lines.length) return String(args.processCode || "").trim().toUpperCase() === "MAI" || String(args.processCode || "").trim().toUpperCase() === "DO" ? "Vui lòng chọn mã sản phẩm và nhập sản lượng trước khi nộp báo cáo" : "Vui lòng nhập ít nhất một máy";
  const explicitK2 = args.processCode === "K2" && String(args.k2ShortageHours ?? "").trim() !== "";
  const f = Number(args.k2ShortageHours);
  if (explicitK2 && (!Number.isFinite(f) || f < 0 || f > 12 || lines.length !== 1)) return "Thiếu sản lượng Kiểm 2 hoặc số máy không hợp lệ";
  const maxMachines = args.maxMachines ?? (args.processCode
    ? getMaxMachineCount(args.processCode, args.machineLines)
    : DEFAULT_MACHINE_REPORT_LINE_LIMIT);
  if (["CAN","EP"].includes(String(args.processCode || "").trim().toUpperCase()) && lines.length !== 1) return "Cán/Ép yêu cầu đúng một máy.";
  if (lines.length > maxMachines) return `Tối đa ${maxMachines} máy`;
  for (const [lineIndex, line] of lines.entries()) {
    const machineCode = line.machineCode.trim();
    const productCode = line.productCode.trim();
    const machineLabel = machineCode ? `Máy ${machineCode}` : `Máy ${lineIndex + 1}`;
    if (["CAN","EP"].includes(String(args.processCode || "").trim().toUpperCase()) && !machineCode) return "Cán/Ép yêu cầu đúng một máy. Vui lòng chọn máy.";
    const manualWithoutMachine = !machineCode && !!productCode && !!args.isProductValid && args.isProductValid("", productCode);

    // Mirror the backend machine-line quantity and time invariants. This is
    // per-line validation, NOT the disabled cross-report daily-hours limit.
    const okRaw = String(line.okQuantity ?? "").trim();
    const ngRaw = String(line.ngQuantity ?? "").trim();
    const can = String(args.processCode || '').trim().toUpperCase() === 'CAN';
    const validQuantity = (raw: string) => raw === '' || (can ? /^\d+(?:\.\d{1,2})?$/ : /^\d+(?:\.0+)?$/).test(raw) && Number.isSafeInteger(Math.round(Number(raw)*(can?100:1)));
    const ep = String(args.processCode || '').trim().toUpperCase() === 'EP';
    if (ep && (!okRaw || !ngRaw)) return `${machineLabel}: phải nhập OK và NG (nhập 0 nếu không có).`;
    if (ep && (line.selectedDefects || []).some(key => !String(line.defects?.[key] ?? '').trim())) return `${machineLabel}: thiếu số lượng chi tiết NG.`;
    if (ep && String(line.actualQuantity ?? '').trim() && (!validQuantity(String(line.actualQuantity).trim()) || Number(line.actualQuantity) !== Number(okRaw) + Number(ngRaw))) return `${machineLabel}: KQSX phải bằng OK + NG.`;
    if (!validQuantity(okRaw) || !validQuantity(ngRaw)) {
      return `${machineLabel}: OK và NG phải là ${can ? 'kg không âm tối đa hai chữ số thập phân' : 'số nguyên không âm'}`;
    }
    if (machineCode) {
      const hoursRaw=String(line.hours??"").trim();
      const minutesRaw=String(line.minutes??"").trim();
      if((hoursRaw&&!/^\d+$/.test(hoursRaw))||(minutesRaw&&!/^\d+$/.test(minutesRaw)))
        return `${machineLabel}: giờ và phút phải là số nguyên không âm`;
      const hours = Number(line.hours || 0);
      const minutes = Number(line.minutes || 0);
      if (!Number.isFinite(hours) || !Number.isInteger(hours) || hours < 0 || hours > 12 ||
          !Number.isInteger(minutes) || minutes < 0 || minutes > 59) {
        return `${machineLabel}: giờ phải không âm và phút phải từ 0 đến 59`;
      }
      const deductionValues = Object.values(line.deductions || {});
      if((line.selectedDeductions||[]).some(key=>!(key in (line.deductions||{}))))
        return `${machineLabel}: mục trừ giờ không còn trong danh mục, vui lòng chọn lại`;
      if (deductionValues.some((value) => String(value ?? "").trim() !== "" &&
          (!Number.isFinite(Number(value)) || Number(value) < 0))) {
        return `${machineLabel}: thời gian trừ phải không âm`;
      }
      const deductions = deductionValues.reduce(
        (total, value) => total + (Number(value) || 0), 0
      );
      const actualHours = hours + minutes / 60;
      const grossHours = actualHours + (explicitK2 ? f : deductions / 60);
      if (!Number.isFinite(actualHours) || actualHours <= 0 || actualHours > 12) {
        return `${machineLabel}: thời gian thực tế phải lớn hơn 0 và không quá 12 giờ`;
      }
      if (!Number.isFinite(grossHours) || grossHours > 12) {
        return `${machineLabel}: thời gian thực tế cộng trừ giờ không được quá 12 giờ`;
      }
      if ((can || String(args.processCode || '').trim().toUpperCase() === 'EP') && (args.canParticipationRequired || line.participationStart || line.participationEnd)) {
        const toMinutes = (value: string): number => {
          if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value || '')) return NaN;
          const [h,m] = value.split(':').map(Number);
          return h*60+m;
        };
        const start=toMinutes(line.participationStart), end=toMinutes(line.participationEnd);
        const duration=end<start ? end+1440-start : end-start;
        if (!Number.isFinite(duration) || duration<=0 || duration>720) return `${machineLabel}: ${can ? 'Cán' : 'Ép'} cần giờ bắt đầu/kết thúc tham gia hợp lệ (tối đa 12 giờ).`;
        if (grossHours*60>duration+1e-7) return `${machineLabel}: tổng giờ máy và khấu trừ vượt khoảng tham gia.`;
      }
    }

    // GC Lồng tay is represented by a blank machine. The product validator is
    // the source of truth for whether that product is valid without a machine.
    // Other machine workflows still fail here because their product validator
    // returns false for an empty machine.
    if ((machineCode || (String(args.processCode || "").trim().toUpperCase() === "DO" && productCode)) && ["GC", "MAI", "DO", "CAN", "EP", "K1", "K2", "XLBV", "SX3"].includes(String(args.processCode || "").trim().toUpperCase())) {
      const ng = Math.max(0, Number(line.ngQuantity) || 0);
      // Reject invalid defect counts rather than truncating silently.
      if (Object.values(line.defects || {}).some(value => {
        const raw=String(value??"").trim();
        return !validQuantity(raw);
      })) return `${machineLabel}: số lượng từng lỗi NG phải là ${can ? "kg không âm tối đa hai chữ số thập phân" : "số nguyên không âm"}`;
      const defectTotal = Object.entries(line.defects || {}).reduce((sum, [key,value]) => sum + (explicitK2 && ["TÁI ĐI CVN", "KQD"].includes(String(args.activeNgOptions?.find(option => option.key === key)?.label || "").normalize("NFC").trim().toUpperCase()) ? 0 : Number(value) || 0), 0);
      if (can ? Object.values(line.defects || {}).reduce((sum,value)=>sum+Math.round((Number(value)||0)*100),0) !== Math.round(ng*100) : defectTotal !== ng) return `${machineLabel}: tổng chi tiết lỗi (${defectTotal}) phải bằng NG (${ng})`;
    }
    if (!args.allowZeroQuantity && Math.max(0, Number(line.okQuantity) || 0) + Math.max(0, Number(line.ngQuantity) || 0) <= 0) return `${machineLabel}: phải nhập OK hoặc NG lớn hơn 0`;
    if (!productCode && String(args.processCode || "").trim().toUpperCase() !== "CAN") return `${machineLabel}: thiếu mã sản phẩm`;
    if (!machineCode && !manualWithoutMachine && !["MAI", "DO", "CAN"].includes(String(args.processCode || "").trim().toUpperCase())) return "Thiếu số máy";
    if (machineCode && args.isMachineValid && !args.isMachineValid(machineCode)) return `Máy ${machineCode} không hợp lệ`;

    // Product selection and validation use the exact product_code from the process master.
    if (productCode && args.isProductValid) {
      const valid = args.isProductValid(machineCode, productCode)
        || args.isProductValid(machineCode, normalizeProduct(productCode));
      if (!valid) return `Sản phẩm ${productCode} không hợp lệ`;
    }
  }
  return null;
}
