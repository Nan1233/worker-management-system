import type { ChangeEvent } from "react";

type Props = {
    decimal?: boolean;
    ok: string; ng: string; single?: boolean; ngEditable?: boolean;
    onOkChange: (event: ChangeEvent<HTMLInputElement>) => void;
    onNgChange?: (event: ChangeEvent<HTMLInputElement>) => void;
};

export default function MachineQuantitySection({ decimal = false, ok, ng, single = false, ngEditable = false, onOkChange, onNgChange }: Props) {
    return <div className="machine-quantity-section">
        <div className="machine-section-title">Sản lượng máy</div>
        <div className="machine-quantity-row machine-worker-quantity-row">
            <label className="machine-quantity-item machine-quantity-ok"><span>OK</span><input id={single ? "machineOkQuantity" : undefined} type="number" min="0" step={decimal ? "0.01" : "1"} inputMode={decimal ? "decimal" : "numeric"} value={ok} onChange={onOkChange} placeholder="0" /></label>
            <label className="machine-quantity-item machine-quantity-ng"><span>NG</span><input id={single ? "machineNgQuantity" : undefined} type="number" min="0" step={decimal ? "0.01" : "1"} inputMode={decimal ? "decimal" : "numeric"} value={ng} readOnly={!ngEditable} aria-readonly={!ngEditable} title={ngEditable ? "Nhập số NG; chi tiết lỗi bên dưới phải khớp" : "Tự động tính từ chi tiết lỗi NG"} onChange={onNgChange} placeholder="0" /></label>
        </div>
        {ngEditable && <small className="worker-field-hint">Nhập NG theo báo cáo; tổng số lượng chi tiết lỗi bên dưới phải bằng NG.</small>}
    </div>;
}
