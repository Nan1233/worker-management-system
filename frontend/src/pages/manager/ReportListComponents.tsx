import type { ReactNode } from "react";

export function ReportPagination({ page, pages, busy, onPrevious, onNext }: {
    page: number; pages: number; busy: boolean;
    onPrevious: () => void; onNext: () => void;
}) {
    return <nav className="management-pagination" aria-label="Phân trang báo cáo">
        <button type="button" aria-label="Trang trước" disabled={busy || page <= 1} onClick={onPrevious}>Trước</button>
        <button type="button" aria-label="Trang sau" disabled={busy || page >= pages} onClick={onNext}>Sau</button>
    </nav>;
}

export function ReportTableState({ columns, error = false, children }: {
    columns: number; error?: boolean; children: ReactNode;
}) {
    return <tr><td colSpan={columns} className={error ? "management-error" : "management-empty"} style={error ? { padding: 48, textAlign: "center", color: "#c24141" } : { padding: 48, textAlign: "center" }}>{children}</td></tr>;
}
