import type { DeductionKey, MachineLineState, NgKey } from "../processPageConfig";

type NgOption = { key: NgKey; code: string; label: string };
type DeductionOption = { key: DeductionKey; label: string };
type BaseProps = {
    line: MachineLineState; index: number;
    updateMachineLine: (index: number, patch: Partial<MachineLineState>) => void;
};

export function MachineDeductionSection({ line, index, isMaiStyleProcess, activeDeductionOptions, updateMachineLine, updateMachineDeduction }: BaseProps & {
    isMaiStyleProcess: boolean; activeDeductionOptions: DeductionOption[];
    updateMachineDeduction: (index: number, key: DeductionKey, value: string) => void;
}) {
    return <div className="machine-detail-values-column machine-detail-values-deduction">
{line.selectedDeductions?.length > 0 && <div className="machine-detail-values-heading machine-detail-values-heading-deduction"><span aria-hidden="true">⏱</span><div><strong>{isMaiStyleProcess ? "Chi tiết dừng máy" : "Chi tiết trừ giờ"}</strong></div></div>}
{line.selectedDeductions?.length > 0 && <div className="worker-dynamic-grid worker-deduction-detail-grid machine-worker-deduction-detail-grid">
{activeDeductionOptions.filter((item) => line.selectedDeductions.includes(item.key)).map((item) => (
<div key={item.key} className="worker-field-block">
<label className="worker-field-label" htmlFor={`machine-${index}-${String(item.key)}`}>{item.label}</label>{item.key === "__otherDeduction" && <><label className="worker-field-label" htmlFor={`other-deduction-name-${index}`}>Lý do trừ giờ khác *</label><input id={`other-deduction-name-${index}`} className="worker-text-input" type="text" maxLength={100} value={line.otherDeductionName || ""} onChange={(event) => updateMachineLine(index, { otherDeductionName: event.target.value })} placeholder="Nhập lý do trước khi nhập phút" required /></>}
<div className="worker-deduction-input-row">
<input id={`machine-${index}-${String(item.key)}`} className="worker-text-input worker-deduction-input" type="number" min="0" inputMode="numeric" value={line.deductions?.[item.key] || ""} disabled={item.key === "__otherDeduction" && !String(line.otherDeductionName || "").trim()} onChange={(event) => updateMachineDeduction(index, item.key, event.target.value)} placeholder="Phút" autoComplete="off" />
<span className="worker-time-unit" aria-hidden="true">phút</span>
</div>
{item.key === "chinhMay" && <div className="worker-field-block worker-adjustment-count-inline">
<label className="worker-field-label" htmlFor={`machine-${index}-adjustmentCount`}>Số lần chỉnh máy</label>
<div className="worker-deduction-input-row">
<input id={`machine-${index}-adjustmentCount`} className="worker-text-input worker-deduction-input" type="number" min="0" inputMode="numeric" value={line.adjustmentCount || ""} onChange={(event) => updateMachineLine(index, { adjustmentCount: event.target.value.replace(/\D/g, "") })} placeholder="0" autoComplete="off" />
<span className="worker-time-unit" aria-hidden="true">lần</span>
</div>
</div>}
</div>
))}
</div>}
</div>;
}

export function MachineDefectSection({ decimal = false, line, index, visibleNgOptions, getDefectDisplayLabel, updateMachineLine, updateMachineDefectValue }: BaseProps & {
    decimal?: boolean; visibleNgOptions: NgOption[]; getDefectDisplayLabel: (item: NgOption) => string;
    updateMachineDefectValue: (index: number, key: string, value: string) => void;
}) {
    return <div className="machine-detail-values-column machine-detail-values-ng">
{line.selectedDefects.length > 0 && <div className="machine-detail-values-heading machine-detail-values-heading-ng"><span aria-hidden="true">⚠</span><div><strong>Chi tiết lỗi NG</strong></div></div>}
{line.selectedDefects.length > 0 && <div className="worker-dynamic-grid worker-ng-grid machine-worker-ng-detail-grid">
{visibleNgOptions.filter((item) => line.selectedDefects.includes(item.key)).map((item) => (
<div key={item.key} className="worker-field-block">
<label className="worker-field-label" htmlFor={`machine-ng-${index}-${item.key}`}>{getDefectDisplayLabel(item)}</label>{item.key === "__otherNg" && <><label className="worker-field-label" htmlFor={`other-ng-name-${index}`}>Tên lỗi NG khác *</label><input id={`other-ng-name-${index}`} className="worker-text-input" type="text" maxLength={100} value={line.otherNgName || ""} onChange={(event) => updateMachineLine(index, { otherNgName: event.target.value })} placeholder="Nhập tên lỗi trước khi nhập số lượng" required /></>}
<input id={`machine-ng-${index}-${item.key}`} className="worker-text-input" name={item.key} value={line.defects[item.key] || ""} disabled={item.key === "__otherNg" && !String(line.otherNgName || "").trim()} onChange={(event) => updateMachineDefectValue(index, item.key, decimal ? event.target.value : event.target.value.replace(/\D/g, ""))} inputMode={decimal ? "decimal" : "numeric"} autoComplete="off" placeholder="Số lượng" />
</div>
))}
</div>}
</div>;
}
