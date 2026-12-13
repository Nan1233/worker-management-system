import type { CSSProperties } from "react";
import type { ProductionReport } from "../../types/production";

// Pure presentation and KPI fallback logic for the pending reports screen.
// Keep persisted snapshots authoritative and avoid side effects in formatting.
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const text = (v: unknown, fallback = "—") => v === null || v === undefined || v === "" ? fallback : String(v);
const getStoredExtraData = (value: unknown): Record<string, unknown> => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
        return value as Record<string, unknown>;
    }
    if (typeof value !== "string") return {};

    try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === "object"
            ? parsed as Record<string, unknown>
            : {};
    } catch {
        // Malformed historical extra_data is treated as absent.
        return {};
    }
};
const processLabel = (report: ProductionReport) => {
    const x = report as ProductionReport & Record<string, unknown>;
    const extra = getStoredExtraData(x.extra_data);
    const workType = String(extra.work_type || x.work_type || "").trim();
    return extra.non_product_work === true && workType
        ? `${text(x.process_name || x.process_code)} · Công việc khác (${workType})`
        : text(x.process_name || x.process_code);
};
const reportNumberFormat = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });
const fmt = (v: unknown) => v == null || v === "" ? "—" : reportNumberFormat.format(num(v));
const isEpReport = (r: Record<string, unknown>) => [7,60003].includes(Number(r.process_id)) || String(r.process_code ?? "").trim().toUpperCase() === "EP";
const nullableHours = (v: unknown): number | null => (typeof v === "number" || typeof v === "string" && v.trim() !== "") && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null;
const epQuantity = (v: unknown): number | null => (typeof v === "number" || typeof v === "string" && /^\d+(?:\.0+)?$/.test(v.trim())) && Number.isSafeInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null;
const canPlan = (rate: unknown, hours: unknown): number | null => {
    const valid = (v: unknown) => (typeof v === "number" || (typeof v === "string" && v.trim() !== "")) && Number.isFinite(Number(v)) && Number(v) >= 0;
    return valid(rate) && valid(hours) ? Number(rate) * Number(hours) : null;
};
const pct = (v: unknown) => v === null || v === undefined ? "—" : `${fmt(v)}%`;
const dateText = (v: unknown) => { const s = String(v || "").slice(0, 10); const [y, m, d] = s.split("-"); return y && m && d ? `${d}/${m}/${y}` : s || "—"; };
const dateValue = (v: Date) => `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
const rangeFor = (value: string, type: "day" | "week" | "month" | "year") => {
    const start = new Date(`${value}T00:00:00`);
    const end = new Date(start);

    if (type === "year") {
        start.setMonth(0, 1);
        end.setMonth(11, 31);
    } else if (type === "month") {
        start.setDate(1);
        end.setMonth(end.getMonth() + 1, 0);
    } else if (type === "week") {
        const offsetFromMonday = (start.getDay() + 6) % 7;
        start.setDate(start.getDate() - offsetFromMonday);
        end.setTime(start.getTime());
        end.setDate(start.getDate() + 6);
    }

    return { dateFrom: dateValue(start), dateTo: dateValue(end) };
};

type ReportFields = ProductionReport & Record<string, unknown>;

function machinePerformanceTotals(lines: Array<Record<string, unknown>>) {
    const machineNetHours = lines.reduce((sum, line) => {
        const gross = Math.max(0, num(line.machine_time_hours));
        const deduction = Math.max(0, num(line.deduction_time_hours));
        return sum + Math.max(0, gross - deduction);
    }, 0);

    const machineStandardTime = lines.reduce((sum, line) => {
        const netHours = Math.max(0, num(line.machine_time_hours) - num(line.deduction_time_hours));
        const lineStandard = Math.max(0, num(line.standard_output));
        return sum + (netHours > 0 && lineStandard > 0 ? netHours * lineStandard : 0);
    }, 0);

    return { machineNetHours, machineStandardTime };
}

function resolveReportStandard(report: ReportFields, extra: Record<string, unknown>) {
    return num(report.standard_output)
        || num(report.target_output)
        || num(report.standard_output_per_hour)
        || num(report.standardOutput)
        || num(extra.standard_output)
        || num(extra.target_output);
}

function resolveReportHours(
    report: ReportFields,
    extra: Record<string, unknown>,
    machineNetHours: number,
) {
    return num(report.actual_time)
        || num(report.actual_hours)
        || num(report.working_hours)
        || num(report.total_working_hours)
        || num(report.tt_gio)
        || num(extra.actual_time)
        || num(extra.actual_hours)
        || num(extra.working_hours)
        || machineNetHours;
}

function positiveSnapshot(value: unknown) {
    return value !== null && value !== undefined && value !== "" ? num(value) : 0;
}


// Read only persisted, internally consistent v1 snapshots; never infer legacy inputs.
const xlbvSavedKpi = (r: Record<string, unknown>) => {
    const unavailable={classification:null,eligibleHours:null,ttDinhMuc:null,nangSuat:null,hv:null,description:null};
    const raw=getStoredExtraData(r.extra_data).xlbv_mapping_v1;
    if(!raw||typeof raw!=="object"||Array.isArray(raw))return unavailable;
    const s=raw as Record<string,unknown>;
    const valid=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=0;
    const qty=(v:unknown)=>v===null||(valid(v)&&Number.isSafeInteger(v));
    const c=s.classification;
    if(s.version!=="xlbv-v1"||(c!=="DIRECT"&&c!=="INDIRECT"&&c!=="OUTSIDE")||
        !valid(s.maxReportHours)||s.maxReportHours===0||!valid(s.workerHours)||s.workerHours>s.maxReportHours||
        !valid(s.eligibleHours)||s.eligibleHours>s.workerHours||!valid(s.trainingFactor)||s.trainingFactor>1||
        !qty(s.output)||!qty(s.ok)||!qty(s.ng))return unavailable;
    if(s.output!==null&&s.ok!==null&&s.ng!==null&&Number(s.output)!==Number(s.ok)+Number(s.ng))return unavailable;
    if(c==="DIRECT"&&(!valid(s.hourlyRate)||s.output===null||s.ok===null||s.ng===null))return unavailable;
    if(c!=="DIRECT"&&(s.eligibleHours!==0||(s.hourlyRate!==null&&!valid(s.hourlyRate))||typeof s.description!=="string"||!s.description.trim()))return unavailable;
    for(const [key,field] of Object.entries({workerHours:"actual_time",hourlyRate:"standard_output",output:"actual_output",ok:"tt_ok",ng:"tt_ng"})){
        const v=r[field];
        if(v==null ? s[key]!==null : nullableHours(v)===null||Number(v)!==s[key])return unavailable;
    }
    const training=nullableHours(r.training_percent_snapshot);
    if(training===null||training/100!==s.trainingFactor)return unavailable;
    const plan=c==="DIRECT"?s.trainingFactor*s.eligibleHours*Number(s.hourlyRate):null;
    const ttDinhMuc=plan!==null&&Number.isFinite(plan)?plan:null;
    return {classification:c,eligibleHours:s.eligibleHours,ttDinhMuc,nangSuat:ttDinhMuc!==null&&ttDinhMuc>0?Number(s.output)/ttDinhMuc*100:null,hv:training,description:typeof s.description==="string"?s.description:null};
};
export { xlbvSavedKpi };

const kpi = (report: ProductionReport) => {
    const fields = report as ReportFields;
    if ([6,60004].includes(Number(fields.process_id)) || String(fields.process_code ?? "").trim().toUpperCase() === "XLBV") {
        const ok=epQuantity(fields.tt_ok),ng=epQuantity(fields.tt_ng),actual=epQuantity(fields.actual_output);
        const saved=xlbvSavedKpi(fields);
        return {ok,ng,actual,...saved,dat:actual!==null&&actual>0&&ok!==null?ok/actual*100:null,pp:actual!==null&&actual>0&&ng!==null?ng/actual*100:null,ngTypeCount:Math.max(num(fields.ng_defect_type_count),num(fields.worker_ng_type_count)),standardMissing:saved.ttDinhMuc===null};
    }
    const sx3 = Number(fields.process_id)===9 || String(fields.process_code ?? "").trim().toUpperCase()==="SX3";
    const ep = isEpReport(fields);
    const ok = ep || sx3 ? epQuantity(fields.tt_ok) : num(fields.tt_ok);
    const ng = ep || sx3 ? epQuantity(fields.tt_ng) : num(fields.tt_ng);
    const commonHourly = ['CAN','EP'].includes(String(fields.process_code ?? '').trim().toUpperCase()) || [7,8,60002,60003].includes(Number(fields.process_id));
    const storedActual: unknown = fields.actual_output;
    const actual = ep || sx3 ? epQuantity(storedActual) : commonHourly
        ? ((typeof storedActual === "number" || (typeof storedActual === "string" && storedActual.trim() !== "")) && Number.isFinite(Number(storedActual)) ? Number(storedActual) : null)
        : num(fields.actual_output) || (ok ?? 0) + (ng ?? 0);
    const extra = getStoredExtraData(fields.extra_data);
    const standard = commonHourly ? num(fields.standard_output) : resolveReportStandard(fields, extra);
    const machineLines = Array.isArray(fields.machine_lines)
        ? fields.machine_lines as Array<Record<string, unknown>>
        : [];
    const { machineNetHours, machineStandardTime } = machinePerformanceTotals(machineLines);
    const actualTime = resolveReportHours(fields, extra, machineNetHours);

    // Persisted KPI snapshots take priority. Missing or nonpositive snapshots
    // fall back to machine-level standards, then the worker-level calculation.
    const storedStandard = fields.tt_dinh_muc
        ?? fields.tt_dinh_muc_snapshot
        ?? fields.standard_time_total
        ?? fields.standardTimeTotal;
    const standardSnapshot = positiveSnapshot(storedStandard);
    const ttDinhMuc = commonHourly ? canPlan(fields.standard_output, fields.actual_time) : standardSnapshot > 0
        ? standardSnapshot
        : (machineStandardTime > 0
            ? machineStandardTime
            : (standard > 0 && actualTime > 0 ? standard * actualTime : 0));

    const storedProductivity = fields.nang_suat_percent
        ?? fields.nang_suat_percent_snapshot
        ?? fields.productivity_percent;
    const productivitySnapshot = positiveSnapshot(storedProductivity);
    const nangSuat = !commonHourly && productivitySnapshot > 0
        ? productivitySnapshot
        : (ttDinhMuc !== null && ttDinhMuc > 0 && actual !== null ? actual / ttDinhMuc * 100 : commonHourly ? null : 0);

    const dat = ep || sx3 ? (actual !== null && actual > 0 && ok !== null ? ok / actual * 100 : null) : actual === null ? null : actual > 0 ? (ok ?? 0) / actual * 100 : 0;
    const pp = ep || sx3 ? (actual !== null && actual > 0 && ng !== null ? ng / actual * 100 : null) : actual === null
        ? (fields.pp_percent == null || String(fields.pp_percent).trim() === "" ? null : num(fields.pp_percent))
        : num(fields.pp_percent) || (actual > 0 ? (ng ?? 0) / actual * 100 : 0);
    const hv = (commonHourly ? fields.training_percent_snapshot : fields.training_percent)
        ?? (commonHourly ? fields.training_percent : fields.training_percent_snapshot)
        ?? fields.worker_training_percent
        ?? fields.hv_percent
        ?? fields.learning_percent
        ?? fields.hoc_viec_percent
        ?? 100;
    const ngTypeCount = Math.max(
        num(fields.ng_defect_type_count),
        num(fields.worker_ng_type_count),
        num(fields.machine_ng_type_count),
    );
    const standardMissing = ttDinhMuc === null || (ttDinhMuc <= 0 && num(fields.standard_missing_lines) > 0);

    return { ok, ng, actual, ttDinhMuc, nangSuat, dat, pp, hv, ngTypeCount, standardMissing };
};

const metricStyle = (type: "productivity" | "pp", value: number | null, ngTypeCount = 0): CSSProperties => {
    if (value === null) return {};
    if (type === "productivity" && (value <= 75 || value > 100)) return { backgroundColor: "#ffd6e7", color: "#9b123f", fontWeight: 800, border: "1px solid #ff9fbe" };
    if (type === "pp" && (value === 0 || ngTypeCount === 1)) return { backgroundColor: "#fff0b8", color: "#795600", fontWeight: 800, border: "1px solid #e3ad20" };
    return {};
};

const reportCodes = (r: ProductionReport, kind: "machine" | "product"): string => {
    const lines = Array.isArray(r.machine_lines) ? r.machine_lines : [];
    const values = lines.map(line => kind === "machine" ? line.machine_code : line.product_code)
        .filter((value): value is string => typeof value === "string" && value.trim().length > 0);
    if (kind === "machine" && r.machine_no?.trim()) values.push(r.machine_no.trim());
    if (kind === "product" && r.product_name?.trim()) values.push(r.product_name.trim());
    return [...new Set(values)].join(", ") || "—";
};

export {
    reportCodes,
    num,
    text,
    getStoredExtraData,
    processLabel,
    fmt,
    canPlan,
    isEpReport,
    nullableHours,
    epQuantity,
    pct,
    dateText,
    dateValue,
    rangeFor,
    kpi,
    metricStyle,
};
