type Report = {
    extra_data?: unknown; process_code?: unknown; process_id?: unknown; operation_type?: unknown;
    product_name?: unknown; machine_no?: unknown; machine_lines?: unknown; machineLines?: unknown;
};
type Row = { machine: string; product: string; quantity: number | null; conflict?: boolean };
const text = (v: unknown) => String(v ?? "").trim();
const identity = (machine: string, product: string) => JSON.stringify([machine.toUpperCase(), product.toUpperCase()]);
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const format = (n: number) => n.toLocaleString("vi-VN");

export function firstKqdSummary(report: Report) {
    let extra: unknown = report.extra_data;
    if (typeof extra === "string") {
        try { extra = JSON.parse(extra); } catch { extra = null; }
    }
    const stored = object(extra).gc_kqd_first_v1;
    const gc = text(report.process_code).toUpperCase() === "GC" || Number(report.process_id) === 1;
    const nest = ["LONG", "NEST", "LỒNG"].includes(text(report.operation_type).toUpperCase());
    if (!Array.isArray(stored) && !(gc && nest)) return null;
    const rows = new Map<string, Row>();
    const lines = Array.isArray(report.machine_lines) ? report.machine_lines : Array.isArray(report.machineLines) ? report.machineLines : [];
    for (const line of lines) {
        const machine = text(line?.machine_code), product = text(line?.product_code);
        if (product) rows.set(identity(machine, product), { machine, product, quantity: null });
    }
    if (!lines.length && text(report.product_name) && !text(report.product_name).includes(",")) {
        const machine = "", product = text(report.product_name);
        rows.set(identity(machine, product), { machine, product, quantity: null });
    }
    const observed = new Map<string, Row>();
    for (const raw of Array.isArray(stored) ? stored : []) {
        const row = object(raw), machine = text(row.machine_code), product = text(row.product_code);
        const quantity = row.quantity;
        if (!product || typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > 100000000) continue;
        const key = identity(machine, product), previous = observed.get(key);
        if (previous) {
            if (previous.quantity !== quantity) observed.set(key, { machine, product, quantity: null, conflict: true });
        } else observed.set(key, { machine, product, quantity });
    }
    // Parent metadata is the sole source; never add a second copy from line defects.
    for (const [key, row] of observed) rows.set(key, row);
    const values = [...rows.values()];
    const recorded = values.filter(row => row.quantity !== null);
    return { rows: values, total: recorded.length ? recorded.reduce((sum, row) => sum + (row.quantity ?? 0), 0) : null };
}

export default function FirstKqdSummary({ report }: { report: Report }) {
    const summary = firstKqdSummary(report);
    if (!summary) return null;
    return <section aria-label="KQD lần 1" style={{ background: "#fff8df", border: "1px solid #e8ce83", borderRadius: 10, padding: 12, margin: "10px 0", minWidth: 0, color: "#694a12" }}>
        <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>KQD lần 1</h3>
        {summary.rows.length ? <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead><tr><th scope="col" style={{ textAlign: "left", padding: 6 }}>Máy</th><th scope="col" style={{ textAlign: "left", padding: 6 }}>Mã sản phẩm</th><th scope="col" style={{ textAlign: "right", padding: 6 }}>KQD lần 1</th></tr></thead>
            <tbody>{summary.rows.map(row => <tr key={identity(row.machine, row.product)}><td style={{ padding: 6 }}>{row.machine || "—"}</td><td style={{ padding: 6 }}>{row.product}</td><td style={{ textAlign: "right", padding: 6 }}>{row.conflict ? "Dữ liệu trùng không khớp" : row.quantity === null ? "Chưa nhập" : format(row.quantity)}</td></tr>)}</tbody>
        </table></div> : <p>Chưa nhập</p>}
        <div style={{ borderTop: "1px solid #e8ce83", paddingTop: 8, marginTop: 8 }}>Tổng đã ghi nhận: <strong>{summary.total === null ? "Chưa nhập" : format(summary.total)}</strong></div>
        <small>Thông tin theo dõi riêng, không tính vào OK, NG, KQSX hoặc năng suất.</small>
    </section>;
}
