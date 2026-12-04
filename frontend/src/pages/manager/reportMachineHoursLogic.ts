import { useEffect, useState, useMemo } from "react";
import { getApprovedReports, getPendingReports, getReportById } from "../../services/productionService";
import type { ProductionReport } from "../../types/production";
import type { CSSProperties } from "react";
type MachineLine = NonNullable<ProductionReport["machine_lines"]>[number];
const formatHours = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });
const machineKey = (value: unknown) => String(value ?? "").trim().toUpperCase();
// Use the same legacy single-machine fallback in list and detail views.
function reportMachineLines(report: ProductionReport): MachineLine[] {
    if (report.machine_lines?.length) return report.machine_lines;
    const machine = machineKey(report.machine_no);
    const raw = report.total_time ?? report.actual_time;
    if (!machine || /[,;\/|+]/.test(machine) || raw == null || String(raw).trim() === "") return [];
    const hours = Number(raw);
    return Number.isFinite(hours) && hours >= 0
        ? [{ machine_code: machine, machine_time_hours: hours } as MachineLine] : [];
}

async function loadShiftLines(report: ProductionReport): Promise<MachineLine[]> {
    const date = String(report.work_date || "").slice(0, 10);
    const code = String(report.worker_code || "").trim();
    const workerId = Number(report.worker_id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !report.shift || (!code && !(workerId > 0))) throw new Error("Thiếu thông tin ca.");
    const filters = { dateFrom: date, dateTo: date, shift: report.shift, processId: report.process_id, search: code || undefined, pageSize: 100, includeMeta: false };
    const entries: Array<{ id: number; source: "pending" | "approved" }> = [];
    const approvedTempIds = new Set<number>();
    const seen = new Set<string>();
    for (const source of ["approved", "pending"] as const) {
        const fetchPage = source === "approved" ? getApprovedReports : getPendingReports;
        for (let page = 1; ; page++) {
            const result = await fetchPage({ ...filters, page });
            for (const item of result.data) {
                const sameWorker = workerId > 0 && Number(item.worker_id) > 0
                    ? Number(item.worker_id) === workerId
                    : Boolean(code) && String(item.worker_code || "").trim() === code;
                if (!sameWorker || Number(item.process_id) !== Number(report.process_id) || item.status === "rejected" || item.status === "need_fix" || !item.id) continue;
                if (source === "approved" && item.source_temp_id) approvedTempIds.add(Number(item.source_temp_id));
                if (source === "pending" && (approvedTempIds.has(Number(item.id)) || item.status === "approved")) continue;
                const key = source + ":" + item.id;
                if (seen.has(key)) continue;
                seen.add(key);
                entries.push({ id: Number(item.id), source });
            }
            if (page >= result.pagination.total_pages) break;
        }
    }
    if (!entries.length) throw new Error("Không có dữ liệu ca.");
    const lines: MachineLine[] = [];
    for (let i = 0; i < entries.length; i += 4) {
        const details = await Promise.all(entries.slice(i, i + 4).map(entry => getReportById(entry.id, entry.source) as Promise<ProductionReport>));
        for (const detail of details) {
            lines.push(...reportMachineLines(detail));
        }
    }
    return lines;
}


function compareMachines(lines: MachineLine[]) {
    const totals = new Map<string, number>();
    const events = new Map<string, { machine: string; hours: number }>();
    for (const line of lines) {
        const machine = machineKey(line.machine_code || line.machine_id);
        const value = line.machine_time_hours ?? line.actual_time_hours;
        if (!machine || value == null || String(value).trim() === "") continue;
        const hours = Number(value);
        if (!Number.isFinite(hours) || hours < 0) continue;
        if (line.machine_event_id) {
            const key = machine + ":" + line.machine_event_id;
            const prior = events.get(key);
            if (!prior || hours > prior.hours) events.set(key, { machine, hours });
        } else totals.set(machine, (totals.get(machine) ?? 0) + hours);
    }
    for (const {machine,hours} of events.values()) totals.set(machine, (totals.get(machine) ?? 0) + hours);
    const rounded = [...totals].map(([machine,hours]) => [machine,Math.round(hours*100)] as const);
    const max = rounded.reduce((highest, [,hours]) => Math.max(highest,hours),0);
    const result: Record<string,string> = Object.create(null);
    if (rounded.length > 1) for (const [machine,hours] of rounded) {
        if (hours < max) result[machine] = `Tổng giờ máy trong ca ${formatHours.format(hours/100)} giờ; thấp hơn mốc ${formatHours.format(max/100)} giờ: ${formatHours.format((max-hours)/100)} giờ.`;
    }
    return result;
}
export function useMachineHourWarnings(report: ProductionReport | null | undefined, enabled = true): Record<string,string> {
    const [loaded,setLoaded] = useState<{report: ProductionReport; warnings: Record<string,string>} | null>(null);
    useEffect(() => {
        let active = true;
        setLoaded(null);
        if (!enabled || !report || !reportMachineLines(report).length) return;
        void loadShiftLines(report).then(lines => {
            if(active) setLoaded({report,warnings:compareMachines(lines)});
        }).catch(() => {});
        return () => {active = false;};
    },[report,enabled]);
    return enabled && loaded !== null && loaded.report === report ? loaded.warnings : {};
}
export const machineHourWarningStyle: CSSProperties = { backgroundColor:"#fff0b8",color:"#795600",border:"1px solid #e3ad20",fontWeight:700 };

const rowMachineCodes = (r: ProductionReport) => [...new Set((r.machine_lines?.length ? r.machine_lines.map(l => machineKey(l.machine_code || l.machine_id)) : [machineKey(r.machine_no)]).filter(Boolean))];
const shiftGroup = (r: ProductionReport) => {
    const workerId = Number(r.worker_id);
    const worker = Number.isSafeInteger(workerId) && workerId > 0 ? `id:${workerId}` : String(r.worker_code || "").trim() ? `code:${String(r.worker_code).trim().toUpperCase()}` : "";
    const date = String(r.work_date || "").slice(0,10);
    return worker && date && r.shift && r.process_id ? JSON.stringify([worker,date,r.shift,r.process_id]) : "";
};
function visibleRowWarnings(reports: ProductionReport[], visible: ProductionReport[] = reports) {
    const groups = new Map<string, ProductionReport[]>();
    for (const r of reports) {
        const key = shiftGroup(r);
        if (!key) continue;
        const rows = groups.get(key) || [];
        rows.push(r); groups.set(key,rows);
    }
    const visibleGroups = new Map<string, ProductionReport[]>();
    for (const row of visible) {
        const key = shiftGroup(row);
        if (!key) continue;
        const group = visibleGroups.get(key);
        if (group) group.push(row);
        else visibleGroups.set(key, [row]);
    }
    const result = new Map<ProductionReport,string>();
    for (const [key, rows] of groups) {
        const visibleRows = visibleGroups.get(key);
        if (!visibleRows?.length) continue;
        const lines: MachineLine[] = [];
        for (const r of rows) {
            lines.push(...reportMachineLines(r));
        }
        const warnings = compareMachines(lines);
        for (const r of visibleRows) {
            const message = rowMachineCodes(r).map(code=>warnings[code] ? code + ": " + warnings[code] : "").filter(Boolean).join("; ");
            if (message) result.set(r,message);
        }
    }
    return result;
}
// Fetch summary rows per date/shift/process, then hydrate only relevant worker groups.
export async function loadListMachineHourContext(visible: ProductionReport[]): Promise<ProductionReport[]> {
    const groups = new Map<string, ProductionReport>();
    for (const r of visible) {
        const key = JSON.stringify([String(r.work_date || "").slice(0,10),r.shift,r.process_id]);
        if (shiftGroup(r) && rowMachineCodes(r).length) groups.set(key,r);
    }
    const entries = [...groups.values()];
    const relevantGroups = new Set(visible.map(shiftGroup).filter(Boolean));
    const all: ProductionReport[] = [];
    for (let i=0;i<entries.length;i+=4) {
        const batches = await Promise.all(entries.slice(i,i+4).map(async r => {
            const date = String(r.work_date).slice(0,10);
            const filters = {dateFrom:date,dateTo:date,shift:r.shift,processId:r.process_id,pageSize:100,includeMeta:false};
            const sources = await Promise.all([getApprovedReports,getPendingReports].map(async fetchPage=>{
                const first = await fetchPage({...filters,page:1});
                const rows = [...first.data];
                const count = Math.max(1,first.pagination.total_pages || 1);
                for(let p=2;p<=count;p+=4) {
                    const pages=await Promise.all(Array.from({length:Math.min(4,count-p+1)},(_,n)=>fetchPage({...filters,page:p+n})));
                    for(const page of pages) rows.push(...page.data);
                }
                return rows;
            }));
            const approvedIds = new Set(sources[0].map(item=>Number(item.source_temp_id)).filter(Boolean));
            const seen = new Set<string>();
            return [...sources[0].map(report => ({report,source:"approved" as const})),...sources[1].filter(item=>item.status!=="approved" && !approvedIds.has(Number(item.id))).map(report=>({report,source:"pending" as const}))].filter(({report,source})=> {
                const key = `${source}:${report.id}`;
                if (!report.id || seen.has(key) || !relevantGroups.has(shiftGroup(report)) || report.status==="rejected" || report.status==="need_fix") return false;
                seen.add(key);
                return true;
            });
        }));
        const selected = batches.flat();
        // Summary endpoints can omit machine_lines. Never assign a multi-machine
        // report total to one machine; hydrate the scoped reports in small batches.
        for (let j=0;j<selected.length;j+=4) {
            const details = await Promise.all(selected.slice(j,j+4).map(async ({report,source}) => {
                if (report.machine_lines?.length) return report;
                const detail = await getReportById(Number(report.id),source) as ProductionReport;
                return { ...report, ...detail, machine_lines: detail.machine_lines };
            }));
            all.push(...details);
        }
    }
    return all;
}
export function useListMachineHourWarnings(reports: ProductionReport[], context: ProductionReport[] | null) {
    return useMemo(() => context ? visibleRowWarnings(context,reports) : new Map<ProductionReport,string>(), [reports,context]);
}
