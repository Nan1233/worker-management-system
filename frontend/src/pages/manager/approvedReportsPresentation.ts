import type { ProductionReport } from "../../types/production";
import { num, text, canPlan, isEpReport, nullableHours, epQuantity, xlbvSavedKpi } from "./managerReportsPresentation";

const kpi = (r: ProductionReport) => {
    const x = r as ProductionReport & Record<string, unknown>;
    if ([6,60004].includes(Number(x.process_id)) || String(x.process_code ?? "").trim().toUpperCase() === "XLBV") {
        const ok=epQuantity(x.tt_ok),ng=epQuantity(x.tt_ng),actual=epQuantity(x.actual_output);
        return {ok,ng,actual,actualTime:nullableHours(x.actual_time),totalTime:nullableHours(x.total_time),...xlbvSavedKpi(x),dat:actual!==null&&actual>0&&ok!==null?ok/actual*100:null,pp:actual!==null&&actual>0&&ng!==null?ng/actual*100:null,ngTypeCount:Math.max(num(x.ng_defect_type_count),num(x.worker_ng_type_count))};
    }
    const sx3 = Number(x.process_id)===9 || String(x.process_code ?? "").trim().toUpperCase()==="SX3";
    const ep = isEpReport(x);
    const ok = ep || sx3 ? epQuantity(x.tt_ok) : num(x.tt_ok); const ng = ep || sx3 ? epQuantity(x.tt_ng) : num(x.tt_ng);
    const commonHourly = ['CAN','EP'].includes(String(x.process_code ?? '').trim().toUpperCase()) || [7,8,60002,60003].includes(Number(x.process_id));
    const storedActual: unknown = x.actual_output;
    const actual = ep || sx3 ? epQuantity(storedActual) : commonHourly
        ? ((typeof storedActual === "number" || (typeof storedActual === "string" && storedActual.trim() !== "")) && Number.isFinite(Number(storedActual)) ? Number(storedActual) : null)
        : num(x.actual_output) || (ok ?? 0) + (ng ?? 0);
    const machineLines = Array.isArray(x.machine_lines) ? x.machine_lines as Record<string, unknown>[] : [];
    const machineGrossTime = machineLines.reduce((sum, line) => sum + Math.max(0, num(line.machine_time_hours)), 0);
    const machineNetTime = machineLines.reduce((sum, line) => {
        const gross = Math.max(0, num(line.machine_time_hours));
        const deduction = Math.max(0, num(line.deduction_time_hours));
        return sum + Math.max(0, gross - deduction);
    }, 0);
    const machineStandardTime = machineLines.reduce((sum, line) => {
        const netHours = Math.max(0, num(line.machine_time_hours) - num(line.deduction_time_hours));
        return sum + (netHours > 0 ? netHours * Math.max(0, num(line.standard_output)) : 0);
    }, 0);
    const standard = commonHourly ? num(x.standard_output) : num(x.standard_output) || num(x.target_output);
    // KPI uses net productive hours; the visible "Thời gian" field uses gross machine time.
    const actualTime = ep || sx3 ? nullableHours(x.actual_time) : commonHourly ? num(x.actual_time) : num(x.actual_time) || machineNetTime;
    const totalTime = ep || sx3 ? nullableHours(x.total_time) : commonHourly ? num(x.total_time) : num(x.total_time) || machineGrossTime;
    const isMaiDo = ['MAI','DO'].includes(String(x.process_code ?? '').trim().toUpperCase());
    const isGcProduct = String(x.process_code ?? '').trim().toUpperCase() === 'GC' && String(x.operation_mode ?? '').trim().toUpperCase() !== 'MACHINE' && machineLines.length === 0;
    const isInspection = ['K1','K2'].includes(String(x.process_code ?? '').trim().toUpperCase());
    const useTrainingPlan = isMaiDo || isGcProduct || isInspection;
    const hv = x.training_percent_snapshot ?? x.training_percent ?? x.hv_percent ?? x.learning_percent ?? x.hoc_viec_percent ?? 0;
    const savedTraining = x.training_percent_snapshot;
    const parsedTraining = savedTraining == null || String(savedTraining).trim() === '' ? NaN : Number(savedTraining);
    const factor = Number.isFinite(parsedTraining) && parsedTraining >= 0 && parsedTraining <= 100 ? parsedTraining / 100 : null;
    const netCapacity = machineLines.length && !isInspection ? machineStandardTime : standard * (actualTime ?? 0);
    const ttDinhMuc = commonHourly ? canPlan(x.standard_output, x.actual_time) : useTrainingPlan ? (factor === null ? 0 : netCapacity * factor) : (num(x.tt_dinh_muc) || machineStandardTime || (standard > 0 && (actualTime ?? 0) > 0 ? standard * (actualTime ?? 0) : 0));
    const nangSuat = (commonHourly || useTrainingPlan) ? (ttDinhMuc !== null && ttDinhMuc > 0 && actual !== null ? actual / ttDinhMuc * 100 : commonHourly ? null : 0) : (num(x.nang_suat_percent) || (ttDinhMuc !== null && ttDinhMuc > 0 && actual !== null ? actual / ttDinhMuc * 100 : 0));
    const dat = ep || sx3 ? (actual !== null && actual > 0 && ok !== null ? ok / actual * 100 : null) : actual === null ? null : actual > 0 ? (ok ?? 0) / actual * 100 : 0;
    const pp = ep || sx3 ? (actual !== null && actual > 0 && ng !== null ? ng / actual * 100 : null) : actual === null
        ? (x.pp_percent == null || String(x.pp_percent).trim() === "" ? null : num(x.pp_percent))
        : num(x.pp_percent) || (actual > 0 ? (ng ?? 0) / actual * 100 : 0);
    const ngTypeCount = Math.max(num(x.ng_defect_type_count), num(x.worker_ng_type_count), num(x.machine_ng_type_count));
    return { ok, ng, actual, actualTime, totalTime, ttDinhMuc, nangSuat, dat, pp, hv, ngTypeCount };
};


const parseMachineDefects = (detail: Record<string, unknown> | null) => {
    const lines = Array.isArray(detail?.machine_lines) ? detail!.machine_lines as Record<string, unknown>[] : [];
    const result: Array<{ name: string; quantity: number; machine: string }> = [];
    for (const line of lines) {
        let raw: unknown = line.defects;
        if (!Array.isArray(raw)) raw = line.defects_json;
        if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { raw = null; } }
        if (raw && !Array.isArray(raw) && typeof raw === "object" && Array.isArray((raw as any).defects)) raw = (raw as any).defects;
        if (Array.isArray(raw)) {
            for (const item of raw as any[]) {
                const quantity = num(item?.quantity ?? item?.qty ?? item?.ng_quantity);
                if (quantity > 0) result.push({ name: text(item?.defect_name || item?.name || item?.defect_code, "NG chưa phân loại"), quantity, machine: text(line.machine_code) });
            }
        } else if (raw && typeof raw === "object") {
            for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
                if (["selectedDefects", "selectedNg", "total", "ngQuantity"].includes(key)) continue;
                const quantity = num(typeof value === "object" && value ? (value as any).quantity ?? (value as any).qty ?? (value as any).ng_quantity : value);
                if (quantity > 0) result.push({ name: text(typeof value === "object" && value ? (value as any).defect_name || (value as any).name || key : key), quantity, machine: text(line.machine_code) });
            }
        }
    }
    return result;
};

export { kpi, parseMachineDefects };
