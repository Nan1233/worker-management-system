import { useEffect, useState, useMemo } from "react";
import { getApprovedReports, getPendingReports, getReportById } from "../../services/productionService";
import type { ProductionReport } from "../../types/production";
import type { CSSProperties } from "react";
type MachineLine = NonNullable<ProductionReport["machine_lines"]>[number];
const formatHours = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });
const machineKey = (value: unknown) => String(value ?? "").trim().toUpperCase();
async function loadShiftLines(report: ProductionReport): Promise<MachineLine[]> {
    const date = String(report.work_date || "").slice(0, 10);
    const code = String(report.worker_code || "").trim();
    const workerId = Number(report.worker_id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !report.shift || (!code && !(workerId > 0))) throw new Error("Thiếu thông tin ca.");
    const filters = { dateFrom: date, dateTo: date, shift: report.shift, processId: report.process_id, search: code || undefined, pageSize: 100, includeMeta: true };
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
            if (Array.isArray(detail.machine_lines)) lines.push(...detail.machine_lines);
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
    const max = Math.max(0,...rounded.map(([,hours])=>hours));
    const result: Record<string,string> = {};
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
        if (!enabled || !report || !report.machine_lines?.length) return;
        void loadShiftLines(report).then(lines => {
            if(active) setLoaded({report,warnings:compareMachines(lines)});
        }).catch(() => {});
        return () => {active = false;};
    },[report,enabled]);
    return enabled && loaded !== null && loaded.report === report ? loaded.warnings : {};
}
export const machineHourWarningStyle: CSSProperties = { backgroundColor:"#fff0b8",color:"#795600",border:"1px solid #e3ad20",fontWeight:700 };
export default function ReportMachineHours({report}: {report:ProductionReport}) {
    const warnings = useMachineHourWarnings(report);
    const lines = report.machine_lines || [];
    if(!lines.length) return <>{report.total_time ?? report.actual_time ?? "—"} giờ</>;
    return <>{lines.map((line,index)=>{
        const machine = machineKey(line.machine_code || line.machine_id);
        const warning = warnings[machine];
        return <span key={index} title={warning} style={{display:"block",...(warning?machineHourWarningStyle:{})}}>{machine || "—"}: {formatHours.format(Number(line.machine_time_hours ?? line.actual_time_hours ?? 0))} giờ</span>;
    })}</>;
}

const rowMachineCodes = (r: ProductionReport) => [...new Set((r.machine_lines?.length ? r.machine_lines.map(l => machineKey(l.machine_code || l.machine_id)) : [machineKey(r.machine_no)]).filter(Boolean))];
const shiftGroup = (r: ProductionReport) => {
    const worker = String(r.worker_code || r.worker_id || "").trim();
    const date = String(r.work_date || "").slice(0,10);
    return worker && date && r.shift && r.process_id ? JSON.stringify([worker,date,r.shift,r.process_id]) : "";
};
function visibleRowWarnings(reports: ProductionReport[]) {
    const groups = new Map<string, ProductionReport[]>();
    for (const r of reports) {
        const key = shiftGroup(r);
        if (!key) continue;
        const rows = groups.get(key) || [];
        rows.push(r); groups.set(key,rows);
    }
    const result = new Map<ProductionReport,string>();
    for (const rows of groups.values()) {
        const lines: MachineLine[] = [];
        for (const r of rows) {
            if (r.machine_lines?.length) lines.push(...r.machine_lines);
            else if (rowMachineCodes(r).length === 1 && (r.total_time ?? r.actual_time) != null) {
                const machine = rowMachineCodes(r)[0];
                const hours = Number(r.total_time ?? r.actual_time);
                if (Number.isFinite(hours) && hours >= 0) lines.push({machine_code:machine,machine_time_hours:hours} as MachineLine);
            }
        }
        const warnings = compareMachines(lines);
        for (const r of rows) {
            const message = rowMachineCodes(r).map(code=>warnings[code] ? code + ": " + warnings[code] : "").filter(Boolean).join("; ");
            if (message) result.set(r,message);
        }
    }
    return result;
}
export function useListMachineHourWarnings(reports: ProductionReport[]) {
    const local = useMemo(()=>visibleRowWarnings(reports),[reports]);
    const [resolved,setResolved] = useState<{reports:ProductionReport[]; warnings:Map<ProductionReport,string>} | null>(null);
    useEffect(()=>{
        let active = true;
        const groups = new Map<string,ProductionReport[]>();
        for (const r of reports) {
            const key = shiftGroup(r);
            if (!key || !rowMachineCodes(r).length) continue;
            const group = groups.get(key) || [];
            group.push(r); groups.set(key,group);
        }
        const result = new Map(local);
        const entries = [...groups.values()];
        const run = async () => {
            for(let i=0;i<entries.length && active;i+=3) {
                await Promise.all(entries.slice(i,i+3).map(async rows=>{
                    try {
                        const warnings = compareMachines(await loadShiftLines(rows[0]));
                        for(const r of rows) result.delete(r);
                        for(const r of rows) {
                            const message = rowMachineCodes(r).map(code=>warnings[code] ? code + ": " + warnings[code] : "").filter(Boolean).join("; ");
                            if(message) result.set(r,message);
                        }
                    } catch { /* retain visible-page comparison if full shift unavailable */ }
                }));
                if(active) setResolved({reports,warnings:new Map(result)});
            }
        };
        void run();
        return ()=>{active=false;};
    },[reports,local]);
    // Immediate comparison for visible rows while authoritative full-shift requests finish.
    return resolved && resolved.reports===reports ? resolved.warnings : local;
}
