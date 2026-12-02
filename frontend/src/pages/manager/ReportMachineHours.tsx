import { useEffect, useState } from "react";
import { getApprovedReports, getPendingReports, getReportById } from "../../services/productionService";
import type { ProductionReport } from "../../types/production";
import "./ReportMachineHours.css";

type MachineLine = NonNullable<ProductionReport["machine_lines"]>[number];

const formatHours = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });

async function loadShiftLines(report: ProductionReport): Promise<MachineLine[]> {
    const date = String(report.work_date || "").slice(0, 10);
    const code = String(report.worker_code || "").trim();
    const workerId = Number(report.worker_id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !report.shift || (!code && !(workerId > 0))) throw new Error("Thiếu thông tin ca.");
    const filters = { dateFrom: date, dateTo: date, shift: report.shift, search: code || undefined, pageSize: 100, includeMeta: true };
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
                if (!sameWorker || item.status === "rejected" || item.status === "need_fix" || !item.id) continue;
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

export default function ReportMachineHours({ lines, report }: { lines?: MachineLine[]; report?: ProductionReport }) {
    const [loaded, setLoaded] = useState<{ report: ProductionReport; lines: MachineLine[] } | null>(null);
    const [failure, setFailure] = useState<ProductionReport | null>(null);
    useEffect(() => {
        let active = true;
        setLoaded(null);
        setFailure(null);
        if (!report) return;
        void loadShiftLines(report).then(data => { if (active) setLoaded({ report, lines: data }); }).catch(() => { if (active) setFailure(report); });
        return () => { active = false; };
    }, [report]);
    const shiftLines = loaded && loaded.report === report ? loaded.lines : null;
    const failed = Boolean(report && failure === report);
    const loading = Boolean(report && !shiftLines && !failed);
    if (loading) return <p role="status">Đang tổng hợp giờ máy trong ca…</p>;
    const selectedLines = shiftLines ?? lines;
    if (!Array.isArray(selectedLines)) return failed ? <p role="status">Chưa lấy được toàn bộ dữ liệu ca.</p> : null;
    const hoursByMachine = new Map<string, number>();
    const seenEvents = new Set<string>();
    for (const line of selectedLines) {
        const machine = String(line.machine_code || line.machine_id || "").trim().toUpperCase();
        const value = line.machine_time_hours ?? line.actual_time_hours;
        if (!machine || value == null || String(value).trim() === "") continue;
        const hours = Number(value);
        if (!Number.isFinite(hours) || hours < 0) continue;
        const eventKey = line.machine_event_id ? machine + ":" + line.machine_event_id : "";
        if (eventKey && seenEvents.has(eventKey)) continue;
        if (eventKey) seenEvents.add(eventKey);
        hoursByMachine.set(machine, (hoursByMachine.get(machine) ?? 0) + hours);
    }

    if (hoursByMachine.size < 2) return failed ? <p role="status">Chưa lấy được toàn bộ dữ liệu ca.</p> : null;
    const machines = [...hoursByMachine].map(([machine, hours]) => ({
        machine,
        hundredths: Math.round(hours * 100),
    }));
    const highest = Math.max(...machines.map(({ hundredths }) => hundredths));

    return (
        <section className="report-machine-hours">
            <h3>Giờ chạy máy trong ca</h3>
            <p>{shiftLines ? "Mốc cao nhất của công nhân trong ca:" : "Mốc cao nhất trong báo cáo này:"} <strong>{formatHours.format(highest / 100)} giờ</strong></p>
            {failed && <p role="status">Chưa lấy đủ dữ liệu ca; chỉ so sánh trong báo cáo hiện tại.</p>}
            <table>
                <thead><tr><th scope="col">Máy</th><th scope="col">Giờ chạy</th><th scope="col">So với mốc</th></tr></thead>
                <tbody>
                    {machines.map(({ machine, hundredths }) => {
                        const difference = highest - hundredths;
                        const shorter = difference > 0;
                        return (
                            <tr key={machine} className={shorter ? "report-machine-hours-shorter" : undefined}>
                                <th scope="row">{machine}</th>
                                <td>{formatHours.format(hundredths / 100)} giờ</td>
                                <td>{shorter ? `Thấp hơn ${formatHours.format(difference / 100)} giờ` : "Bằng mốc"}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </section>
    );
}
