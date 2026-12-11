import type { ProductStandardOption } from "../../../services/masterDataService";
import { getFullProductCode } from "../productSuggestionRules";

export function isFirstKqdEnabled(code: string, products: ProductStandardOption[]): boolean {
    const canonical = getFullProductCode(code, products, "GC").trim().toUpperCase();
    return !!canonical && products.some(item => item.product_code.trim().toUpperCase() === canonical && Number(item.gc_kqd_first_enabled) === 1);
}

export default function FirstKqdField({ value, onChange, disabled, machineTotal }: {
    value: string; onChange: (value: string) => void; disabled?: boolean; machineTotal?: number;
}) {
    return <div style={{ display: "grid", gap: 6, minWidth: 0, margin: "10px 0", padding: 12, border: "1px solid #e8ce83", borderRadius: 10, background: "#fff8df", color: "#694a12" }}>
        {machineTotal !== undefined && <div style={{ fontSize: 13 }}>Tổng sản lượng: <strong>{machineTotal.toLocaleString("vi-VN")}</strong> (OK + NG)</div>}
        <label style={{ display: "grid", gap: 6, minWidth: 0, fontWeight: 600 }}>
            KQD lần 1
            <input className="worker-text-input" type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" value={value} disabled={disabled}
                placeholder="Nhập số lượng (không bắt buộc)"
                onChange={event => { const next = event.target.value; if (/^\d*$/.test(next) && (next === "" || Number(next) <= 100000000)) onChange(next); }}
                style={{ width: "100%", minWidth: 0, boxSizing: "border-box", font: "inherit", background: "#fff", color: "#382b13" }} />
        </label>
        <small>Chỉ ghi nhận KQD lần 1, không tính vào OK, NG hoặc sản lượng.</small>
    </div>;
}
