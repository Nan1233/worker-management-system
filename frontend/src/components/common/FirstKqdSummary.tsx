import { firstKqdSummary, identity, type Report } from "./firstKqdSummaryData";
const format = (n: number) => n.toLocaleString("vi-VN");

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
