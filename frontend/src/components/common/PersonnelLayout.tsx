import { Search, X } from "lucide-react";
import type { ReactNode } from "react";

export function PersonnelSearch({ variant, value, onChange }: { variant: "admin" | "manager"; value: string; onChange: (value: string) => void }) {
    const admin = variant === "admin";
    return <div className={admin ? "admin-search" : "personnel-search"}><Search size={admin ? 17 : 16}/><input aria-label={admin ? "Tìm kiếm tài khoản" : "Tìm kiếm nhân sự"} value={value} onChange={event => onChange(event.target.value)} placeholder={admin ? "Tìm tên, tài khoản, mã công nhân, công đoạn..." : "Tìm tên hoặc mã nhân sự..."} /></div>;
}

export function PersonnelLoadState({ variant, loading, message, onRetry, compact = false }: { variant: "admin" | "manager"; loading: boolean; message: string; onRetry?: () => void; compact?: boolean }) {
    const admin = variant === "admin";
    return <div className={admin ? (compact ? "admin-state compact" : "admin-state") : (compact ? "personnel-state compact" : "personnel-state")} role={loading ? "status" : "alert"}>{message}{!loading && onRetry && <> <button className={admin ? "admin-btn secondary" : "personnel-secondary"} type="button" onClick={onRetry}>Thử tải lại</button></>}</div>;
}

export function PersonnelDialog({ variant, heading, busy, onClose, children }: { variant: "admin" | "manager"; heading: ReactNode; busy: boolean; onClose: () => void; children: ReactNode }) {
    const admin = variant === "admin";
    return <div className={admin ? "admin-modal-backdrop" : "personnel-modal-backdrop"}><div className={admin ? "admin-modal" : "personnel-modal"} role="dialog" aria-modal="true" aria-labelledby={admin ? "admin-account-dialog-title" : "personnel-dialog-title"}>
        <div className={admin ? "admin-modal-head" : "modal-head"}><div>{heading}</div><button type="button" aria-label="Đóng biểu mẫu" disabled={busy} onClick={onClose}><X size={18}/></button></div>
        {children}
    </div></div>;
}
