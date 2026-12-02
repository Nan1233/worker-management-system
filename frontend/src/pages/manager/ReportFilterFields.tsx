import type { CSSProperties } from "react";

type Period = "day" | "week" | "month" | "year";
type DateRange = { dateFrom: string; dateTo: string };
type Props = {
    searchKeyword: string; date: string; process: string; shift: string; range: DateRange | null;
    processes: string[]; shifts: string[];
    disabled?: boolean; pendingLayout?: boolean;
    onSearchChange: (value: string) => void; onDateChange: (value: string) => void;
    onProcessChange: (value: string) => void; onShiftChange: (value: string) => void;
    onQuick: (period: Period) => void; getToday: () => string;
    rangeFor: (date: string, period: Period) => DateRange;
};

export default function ReportFilterFields({ searchKeyword, date, process, shift, range, processes, shifts, disabled, pendingLayout = false, onSearchChange, onDateChange, onProcessChange, onShiftChange, onQuick, getToday, rangeFor }: Props) {
    const fieldStyle = (gridArea: string): CSSProperties | undefined => pendingLayout ? { gridArea, display: "flex", flexDirection: "column", gap: 4, minWidth: 0 } : undefined;
    return <>
        <label className="pending-search" style={pendingLayout ? { gridArea: "search", display: "flex", flexDirection: "column", alignSelf: "end", gap: 4, minWidth: 0, position: "relative" } : undefined}><span style={pendingLayout ? { position: "static", display: "block", width: "auto", height: "auto", border: 0, fontSize: 12, lineHeight: "16px", color: "#526b88", zIndex: "auto" } : undefined}>Tìm kiếm</span><input value={searchKeyword} disabled={disabled} onChange={e => onSearchChange(e.target.value)} aria-label="Tìm báo cáo theo mã hoặc công nhân" placeholder="Tìm kiếm mã báo cáo, công nhân..." /></label>
        <label className="pending-date-filter" style={fieldStyle("date")}><span>Ngày báo cáo</span><input type="date" value={date} disabled={disabled} onChange={e => onDateChange(e.target.value)} /></label>
        <div className="pending-quick-filters" style={pendingLayout ? { gridArea: "quick", minWidth: 0 } : undefined}>
            {(["Hôm nay", "Tuần này", "Tháng này", "Năm này"] as const).map(label => {
                const type = label === "Hôm nay" ? "day" : label === "Tuần này" ? "week" : label === "Tháng này" ? "month" : "year";
                const active = type === "day" ? !range && date === getToday() : Boolean(range && date === getToday() && range.dateFrom === rangeFor(date, type).dateFrom && range.dateTo === rangeFor(date, type).dateTo);
                return <button key={label} type="button" className={active ? "active" : ""} aria-pressed={active} disabled={disabled} onClick={() => onQuick(type)}>{label}</button>;
            })}
        </div>
        <label className="pending-process-filter" style={fieldStyle("process")}><span>Công đoạn</span><select value={process} disabled={disabled} onChange={e => onProcessChange(e.target.value)}><option value="">Tất cả</option>{processes.map(p => <option key={p} value={p}>{p}</option>)}</select></label>
        <label className="pending-shift-filter" style={fieldStyle("shift")}><span>Ca làm việc</span><select value={shift} disabled={disabled} onChange={e => onShiftChange(e.target.value)}><option value="">Tất cả</option>{shifts.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
    </>;
}
