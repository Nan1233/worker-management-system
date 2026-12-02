export const REJECT_REASONS = ["Báo cáo trùng", "Sai sản lượng", "Sai thời gian", "Sai máy hoặc sản phẩm", "Thiếu dữ liệu", "Lý do khác"];

export default function ReportRejectFields({ reason, detail, onReasonChange, onDetailChange, detailLabel = "Chi tiết", placeholder = "Nhập thêm nếu cần...", rows = 3 }: {
    reason: string; detail: string; onReasonChange: (value: string) => void; onDetailChange: (value: string) => void;
    detailLabel?: string; placeholder?: string; rows?: number | null;
}) {
    return <>
        <label>Lý do<select value={reason} onChange={e => onReasonChange(e.target.value)}>{REJECT_REASONS.map(item => <option key={item}>{item}</option>)}</select></label>
        <label>{detailLabel}<textarea value={detail} onChange={e => onDetailChange(e.target.value)} rows={rows ?? undefined} placeholder={placeholder} /></label>
    </>;
}
