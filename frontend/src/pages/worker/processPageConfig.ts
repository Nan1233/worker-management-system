import { PROCESS_FORM_SCHEMAS } from "./processFormSchemas";
import { getCanonicalProcessId } from "../../utils/processAccess";

export type FormState = {
    [key: string]: string;
    workDate: string;
    shift: string;
    workerCode: string;
    workerName: string;
    trainingPercent: string;
    machineNo: string;
    totalTime: string;
    actualTime: string;
    actualHours: string;
    actualMinutes: string;
    deductionTime: string;
    xlbvClassification: string;
    xlbvEligibleHours: string;
    xlbvDescription: string;
    k2ShortageHours: string;
    k2WorkbookMode: string;
    productName: string;
    standardOutput: string;
    actualOutput: string;
    ttOk: string;
    ttNg: string;
    otherNgName: string;
    otherDeductionName: string;
    kqdDapLai: string;
    kqdTuot: string;
    voDoLong: string;
    xuocDoLong: string;
    congGay: string;
    xoay: string;
    khongDut: string;
    baviaHut: string;
    ppcm: string;
    loiCaoSu: string;
    ngKichThuoc: string;
    catLem: string;
    note: string;
    executionMethod: string;
};

export type DeductionState = {
    [key: string]: string;
    thieuSanLuong: string;
    batMay: string;
    chuyenMa: string;
    chinhMay: string;
    choChinhMay: string;
    matDien: string;
    matKhi: string;
    choHang: string;
    baoDuongMay: string;
    nghiGiaiLao: string;
    giaoCa: string;
    dungMayHoTro: string;
    giatCs: string;
    fiveS: string;
    hocViec: string;
    diMuonVeSom: string;
};

export type NgKey = string;
export type OperationType = "CUT" | "LONG";
export type OperationMode = "MANUAL" | "MACHINE";

export type MachineLineState = {
  id?: number;
    machineEventId?: number | null;
    kqdFirst?: string;
    machineCode: string;
    productCode: string;
    materialCode: string;
    grindingMachineNo: string;
    participationStart: string;
    participationEnd: string;
    otherNgName?: string;
    otherDeductionName?: string;
    hours: string;
    minutes: string;
    adjustmentMinutes: string;
    adjustmentCount: string;
    deductions: DeductionState;
    selectedDeductions: DeductionKey[];
    actualQuantity: string;
    okQuantity: string;
    ngQuantity: string;
    standardOutputPerHour: number;
    standardTimeSeconds: number | null;
    standardSource: "MACHINE" | "DEFAULT" | null;
    standardLoading: boolean;
    standardError: string;
    selectedDefects: string[];
    defects: Record<string, string>;
};

export const createEmptyMachineLine = (): MachineLineState => ({
    machineCode: "",
    kqdFirst: "",
    productCode: "",
    materialCode: "",
    grindingMachineNo: "",
    participationStart: "",
    participationEnd: "",
    otherNgName: "",
    otherDeductionName: "",
    hours: "",
    minutes: "",
    adjustmentMinutes: "",
    adjustmentCount: "",
    deductions: { ...initialDeduction },
    selectedDeductions: [],
    actualQuantity: "",
    okQuantity: "",
    ngQuantity: "",
    standardOutputPerHour: 0,
    standardTimeSeconds: null,
    standardSource: null,
    standardLoading: false,
    standardError: "",
    selectedDefects: [],
    defects: {}
});

export type DeductionKey = Extract<keyof DeductionState, string>;

export const processMap: Record<string, { id: number; title: string; machineLabel: string }> = Object.fromEntries(
    Object.entries(PROCESS_FORM_SCHEMAS).map(([slug, schema]) => [
        slug,
        { id: getCanonicalProcessId(schema.processId, schema.processCode), title: schema.title, machineLabel: schema.machineLabel },
    ]),
);

export const deductionOptions: Array<{ key: DeductionKey; label: string }> = [
    { key: "thieuSanLuong", label: "Thiếu sản lượng" },
    { key: "batMay", label: "Bật máy, xét máy" },
    { key: "chuyenMa", label: "Chuyển mã" },
    { key: "chinhMay", label: "Chỉnh máy" },
    { key: "choChinhMay", label: "Chờ chỉnh máy" },
    { key: "matDien", label: "Mất điện" },
    { key: "matKhi", label: "Mất khí" },
    { key: "choHang", label: "Chờ hàng" },
    { key: "baoDuongMay", label: "Bảo dưỡng máy" },
    { key: "nghiGiaiLao", label: "Nghỉ giải lao" },
    { key: "giaoCa", label: "Giao ca" },
    { key: "dungMayHoTro", label: "Dừng máy đi hỗ trợ" },
    { key: "giatCs", label: "Giặt CS/Cân CS, Tuốt-Tái PP, GL" },
    { key: "fiveS", label: "5S" },
    { key: "hocViec", label: "Học việc, đào tạo" },
    { key: "diMuonVeSom", label: "Đi muộn về sớm" },
];

export const allNgOptions: Array<{ key: NgKey; id?: number; code: string; label: string }> = [
    { key: "cat01", code: "1", label: "1 — Cao su không đứt" },
    { key: "cat02", code: "2", label: "2 — Cắt lẹm" },
    { key: "cat03", code: "3", label: "3 — Cắt phạm" },
    { key: "cat04", code: "4", label: "4 — Cao su ngắn" },
    { key: "cat05", code: "5", label: "5 — Cao su dài" },
    { key: "cat06", code: "6", label: "6 — Bavia cao su" },
    { key: "cat07", code: "7", label: "7 — Phế phẩm chỉnh máy" },
    { key: "cat08", code: "8", label: "8 — Lỗi cao su ( NCC )" },
    { key: "cat09", code: "9", label: "9 — Lẫn cao su" },
    { key: "cat10", code: "10", label: "10 — Khác" },
    { key: "long01", code: "1", label: "1 — Không qua dưỡng" },
    { key: "long02", code: "2", label: "2 — Cao su vỡ" },
    { key: "long03", code: "3", label: "3 — Trục xước" },
    { key: "long04", code: "4", label: "4 — Trục gãy, cong" },
    { key: "long05", code: "5", label: "5 — Thiếu cao su" },
    { key: "long06", code: "6", label: "6 — Lẫn trục" },
    { key: "long07", code: "7", label: "7 — Lẫn cao su" },
    { key: "long08", code: "8", label: "8 — Khác" },
];


export const getCurrentLocalDate = (): string => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
};

export const shiftLocalDate = (dateValue: string, dayOffset: number): string => {
    const [year, month, day] = dateValue.split("-").map(Number);
    if (!year || !month || !day) return dateValue;
    const date = new Date(year, month - 1, day);
    date.setDate(date.getDate() + dayOffset);
    const nextYear = date.getFullYear();
    const nextMonth = String(date.getMonth() + 1).padStart(2, "0");
    const nextDay = String(date.getDate()).padStart(2, "0");
    return `${nextYear}-${nextMonth}-${nextDay}`;
};

export const getWorkerMaxWorkDate = (): string => getCurrentLocalDate();
export const getWorkerMinWorkDate = (): string => shiftLocalDate(getCurrentLocalDate(), -14);
export const clampWorkerWorkDate = (dateValue: string): string => {
    const minDate = getWorkerMinWorkDate();
    const maxDate = getWorkerMaxWorkDate();
    if (!dateValue) return maxDate;
    if (dateValue < minDate) return minDate;
    if (dateValue > maxDate) return maxDate;
    return dateValue;
};
export const getWorkerAllowedWorkDates = (): Array<{ value: string; label: string }> => {
    const today = getCurrentLocalDate();
    return Array.from({ length: 15 }, (_, index) => {
        const value = shiftLocalDate(today, -index);
        const [year, month, day] = value.split("-").map(Number);
        const date = new Date(year, month - 1, day);
        const formatted = date.toLocaleDateString("vi-VN", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
        const prefix = index === 0 ? "Hôm nay" : index === 1 ? "Hôm qua" : "";
        return { value, label: prefix ? `${prefix} - ${formatted}` : formatted };
    });
};

export const decimalHoursToText = (value: string): string => {
    const normalized = value.trim().toLowerCase().replace(",", ".");
    const hourMinuteMatch = normalized.match(/^(\d{1,2})\s*(?:h|:|g)\s*(\d{1,2})$/);
    const parsedHours = hourMinuteMatch
        ? Number(hourMinuteMatch[1]) + Math.min(59, Number(hourMinuteMatch[2])) / 60
        : Number(normalized || 0);
    const decimalHours = Math.max(0, Number.isFinite(parsedHours) ? parsedHours : 0);
    const hours = Math.floor(decimalHours);
    const minutes = Math.round((decimalHours - hours) * 60);
    if (minutes === 60) return `${hours + 1} giờ 0 phút`;
    return `${hours} giờ ${minutes} phút`;
};

export const initialForm: FormState = {
    gcWorkerTotalHours: "", gcWorkerDeductionHours: "",
    workDate: getCurrentLocalDate(), shift: "A", workerCode: "", workerName: "", trainingPercent: "",
    machineNo: "", xlbvClassification: "", xlbvEligibleHours: "", xlbvDescription: "", k2ShortageHours: "", k2WorkbookMode: "", totalTime: "", actualTime: "", actualHours: "", actualMinutes: "", deductionTime: "",
    productName: "", standardOutput: "", actualOutput: "", ttOk: "", ttNg: "", otherNgName: "", otherDeductionName: "", k1DeductionWork: "", kqdFirst: "", kqdDapLai: "", kqdTuot: "",
    voDoLong: "", xuocDoLong: "", congGay: "", xoay: "", khongDut: "", baviaHut: "", ppcm: "", loiCaoSu: "",
    ngKichThuoc: "", catLem: "", note: "", executionMethod: "AUTO",
};

export const initialDeduction: DeductionState = {
    thieuSanLuong: "", batMay: "", chuyenMa: "", chinhMay: "", choChinhMay: "", matDien: "", matKhi: "",
    choHang: "", baoDuongMay: "", nghiGiaiLao: "", giaoCa: "", dungMayHoTro: "", giatCs: "", fiveS: "", hocViec: "", diMuonVeSom: "",
};
