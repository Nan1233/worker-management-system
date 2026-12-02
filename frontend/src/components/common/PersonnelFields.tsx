import type { ReactNode } from "react";

export function PersonnelInput({ label, value, onChange, type, min, max, placeholder }: {
    label: ReactNode; value: string; onChange: (value: string) => void;
    type?: string; min?: string; max?: string; placeholder?: string;
}) {
    return <label>{label}<input type={type} min={min} max={max} value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} /></label>;
}

export function PersonnelStatus({ value, onChange }: {
    value: "active" | "inactive"; onChange: (value: "active" | "inactive") => void;
}) {
    return <label>Trạng thái<select value={value} onChange={event => onChange(event.target.value as "active" | "inactive")}><option value="active">Đang hoạt động</option><option value="inactive">Ngừng hoạt động</option></select></label>;
}
