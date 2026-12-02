import ReportRejectFields from "./ReportRejectFields";

type Props = {
    reason: string; detail: string;
    onReasonChange: (value: string) => void; onDetailChange: (value: string) => void;
    busy: boolean; onClose: () => void; onConfirm: () => void;
    variant?: "detail" | "review";
};

export default function ReportRejectDialog({ reason, detail, onReasonChange, onDetailChange, busy, onClose, onConfirm, variant = "detail" }: Props) {
    const fields = { reason, detail, onReasonChange, onDetailChange };
    if (variant === "review") {
        return <div className="review-modal-backdrop" onMouseDown={onClose}>
            <div className="review-modal" onMouseDown={e => e.stopPropagation()}>
                <h2>Từ chối báo cáo</h2>
                <ReportRejectFields {...fields} detailLabel="Ghi chú" placeholder="Nhập thêm lý do nếu cần..." rows={null} />
                <div className="review-modal-actions"><button type="button" onClick={onClose}>Hủy</button><button className="reject" type="button" onClick={onConfirm} disabled={busy}>Từ chối</button></div>
            </div>
        </div>;
    }
    return <div className="detail-reject-modal-backdrop" role="dialog" aria-modal="true">
        <div className="detail-reject-modal">
            <h3>Từ chối báo cáo</h3>
            <ReportRejectFields {...fields} />
            <div className="detail-reject-modal-actions"><button type="button" onClick={onClose} disabled={busy}>Hủy</button><button type="button" className="detail-reject-button" onClick={onConfirm} disabled={busy}>{busy ? "Đang xử lý..." : "Xác nhận từ chối"}</button></div>
        </div>
    </div>;
}
