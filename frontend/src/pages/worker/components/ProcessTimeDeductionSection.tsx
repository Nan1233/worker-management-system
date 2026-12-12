import { WorkerOptionDropdown, WorkerTimeInput } from "./WorkerFormControls";
import type { Dispatch, SetStateAction } from "react";
import type { DeductionKey, DeductionState, FormState } from "../processPageConfig";
import AppIcon from "../../../components/common/AppIcon";
import { MAX_TOTAL_WORK_MINUTES, getDeductionMinutes, parseFlexibleTime } from "../processFormUtils";

interface DeductionOption { key: DeductionKey; label: string; code?: string; }
interface Props {
    processCode?: string;
    form: FormState;
    setForm: Dispatch<SetStateAction<FormState>>;
    deductions: DeductionState;
    activeDeductionOptions: DeductionOption[];
    selectedDeduction: DeductionKey[];
    showDeduction: boolean;
    setShowDeduction: Dispatch<SetStateAction<boolean>>;
    onToggleDeduction: (key: DeductionKey, checked: boolean) => void;
    onUpdateDeduction: (key: DeductionKey, value: string) => void;
    onNormalizeDeduction: (key: DeductionKey) => void;
    onWarning: (message: string) => void;
    onOtherDeductionName: (value: string) => void;
}

export default function ProcessTimeDeductionSection({ processCode = "", form, setForm, deductions, activeDeductionOptions, selectedDeduction, showDeduction, setShowDeduction, onToggleDeduction, onUpdateDeduction, onNormalizeDeduction, onWarning, onOtherDeductionName }: Props) {
    const explicitK2 = processCode.toUpperCase() === "K2" && String(form.k2ShortageHours ?? "").trim() !== "";
    const grossAdditionMinutes = explicitK2 ? Number(form.k2ShortageHours) * 60 : getDeductionMinutes(deductions);
    const displayCode = (item: DeductionOption) => String(item.label || "").trim();
    const formatHours = (value: string): string => {
        const number = Number(String(value ?? "").replace(",", "."));
        return Number.isFinite(number) ? number.toLocaleString("vi-VN", { minimumFractionDigits: 0, maximumFractionDigits: 2 }) : "0";
    };

    const handleHoursChange = (rawValue: string) => {
        const value = rawValue.replace(/\D/g, "");
        if (value !== "" && Number(value) > 12) { onWarning("Thời gian tối đa là 12 giờ"); return; }
        const hours = Number(value) || 0;
        const deductionMinutes = grossAdditionMinutes;
        const currentMinutes = hours === 12 ? 0 : Math.min(59, Number(form.actualMinutes) || 0);
        if (hours * 60 + currentMinutes + deductionMinutes > MAX_TOTAL_WORK_MINUTES) { onWarning("Không thể chọn số giờ này vì tổng thời gian sẽ vượt quá 12 giờ"); return; }
        setForm((prev) => {
            const minutes = hours === 12 ? 0 : Math.min(59, Number(prev.actualMinutes) || 0);
            const actualTime = hours + minutes / 60;
            const deductionTime = parseFlexibleTime(prev.deductionTime);
            return { ...prev, actualHours: value, actualMinutes: hours === 12 ? "0" : prev.actualMinutes, actualTime: String(actualTime), totalTime: String(actualTime + (explicitK2 ? Number(prev.k2ShortageHours) : Number.isFinite(deductionTime) ? deductionTime : 0)) };
        });
    };

    const handleMinutesChange = (rawValue: string) => {
        const value = rawValue.replace(/\D/g, "");
        if (value !== "" && Number(value) > 59) return;
        const hours = Number(form.actualHours) || 0;
        const minutes = Number(value) || 0;
        const deductionMinutes = grossAdditionMinutes;
        if (hours === 12 && minutes > 0) { onWarning("Đã đủ 12 giờ nên số phút phải bằng 0"); return; }
        if (hours * 60 + minutes + deductionMinutes > MAX_TOTAL_WORK_MINUTES) { onWarning("Không thể tăng số phút vì tổng thời gian sẽ vượt quá 12 giờ"); return; }
        setForm((prev) => {
            const actualTime = hours + minutes / 60;
            const deductionTime = parseFlexibleTime(prev.deductionTime);
            return { ...prev, actualMinutes: value, actualTime: String(actualTime), totalTime: String(actualTime + (explicitK2 ? Number(prev.k2ShortageHours) : Number.isFinite(deductionTime) ? deductionTime : 0)) };
        });
    };

    return (
        <section className="worker-form-card">
            <style>{".worker-time-grid,.machine-worker-time-grid{display:grid!important;grid-template-columns:minmax(0,1.7fr) repeat(2,minmax(0,1fr))!important;gap:10px!important;align-items:stretch!important}.worker-time-grid>.worker-time-item,.machine-worker-time-grid>.worker-time-item{min-width:0!important;width:auto!important;grid-column:auto!important}@media(max-width:700px){.worker-time-grid,.machine-worker-time-grid{grid-template-columns:minmax(0,1fr)!important}}"}</style>
            <h2 className="worker-card-title"><span><AppIcon name="clock" size={15} /></span> Hiệu suất &amp; Thời gian</h2>
            {explicitK2 && <div className="worker-field-block"><label htmlFor="k2-shortage-hours">Thiếu sản lượng (F, giờ)</label><input id="k2-shortage-hours" className="worker-text-input" type="number" min="0" max="12" step="any" value={form.k2ShortageHours} onChange={event => { const raw = event.target.value; const f = Number(raw); const w = Number(form.actualHours || 0) + Number(form.actualMinutes || 0) / 60; if (raw === "" || !Number.isFinite(f) || f < 0 || f + w > 12) return; setForm(current => ({ ...current, k2ShortageHours: raw, totalTime: String(w + f) })); }} /></div>}
            <div className="worker-time-grid">
                <div className="worker-time-item" data-worker-time="actual">
                    <label>Thời gian làm việc thực tế <span className="worker-time-required">*</span></label>
                    <WorkerTimeInput hours={form.actualHours} minutes={form.actualMinutes} minutesDisabled={Number(form.actualHours) >= 12 || (Number(form.actualHours) || 0) * 60 + grossAdditionMinutes >= MAX_TOTAL_WORK_MINUTES} onHoursChange={handleHoursChange} onMinutesChange={handleMinutesChange} />
                    
                </div>
                <div className="worker-time-item worker-time-computed" data-worker-time="deduction">
                    <label>{String(processCode).toUpperCase() === "K1" ? "Nhập giờ trừ" : "Thời gian trừ"}</label>
                    <div className="worker-time-value-with-unit"><input data-worker-time-value="deduction" value={formatHours(form.deductionTime)} readOnly aria-readonly="true" /><span>giờ</span></div>
                </div>
                <div className="worker-time-item worker-time-computed" data-worker-time="total">
                    <label>Tổng thời gian</label>
                    <div className="worker-time-value-with-unit"><input data-worker-time-value="total" value={formatHours(form.totalTime)} readOnly aria-readonly="true" /><span>giờ</span></div>
                    
                </div>
            </div>
            {String(processCode).toUpperCase() === "K1" && <div className="worker-field-block" data-k1-deduction-work>
                <label className="worker-field-label" htmlFor="k1DeductionWork">Công việc trừ giờ (ghi rõ nội dung)</label>
                <input id="k1DeductionWork" className="worker-text-input" value={form.k1DeductionWork || ""} onChange={(event) => setForm((current) => ({ ...current, k1DeductionWork: event.target.value }))} placeholder="Ví dụ: quét nhà, kéo hàng, 5S..." maxLength={500} autoComplete="off" />
                
            </div>}
            <WorkerOptionDropdown open={showDeduction} onToggle={() => setShowDeduction((prev) => !prev)} controls="worker-deduction-options" title={<>⏱ {String(processCode).toUpperCase() === "K1" ? "Nhập giờ trừ" : "Thời gian trừ"}</>} summary={selectedDeduction.length > 0 ? `${selectedDeduction.length} loại · ${(getDeductionMinutes(deductions) / 60).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} giờ` : "Không có thời gian trừ"}>{() => <>{activeDeductionOptions.length === 0 ? <div className="worker-dropdown-empty" role="status">Chưa có loại thời gian trừ được cấu hình cho công đoạn này.</div> : activeDeductionOptions.map((item) => (
                        <label key={item.key} className="worker-dropdown-option">
                            <input type="checkbox" checked={selectedDeduction.includes(item.key)} onChange={(event) => onToggleDeduction(item.key, event.target.checked)} />
                            <span>{displayCode(item)}</span>
                        </label>
                    ))}</>}</WorkerOptionDropdown>
            {selectedDeduction.length > 0 && <div className="worker-dynamic-grid worker-deduction-detail-grid">
                {activeDeductionOptions.filter((item) => selectedDeduction.includes(item.key)).map((item) => (
                    <div key={item.key} className="worker-field-block">
                        <label className="worker-field-label" htmlFor={String(item.key)}>{displayCode(item)}</label>
                        {item.key === "__otherDeduction" && <><label className="worker-field-label" htmlFor="other-deduction-name">Lý do trừ giờ khác *</label><input id="other-deduction-name" className="worker-text-input" type="text" maxLength={100} value={form.otherDeductionName || ""} onChange={(event) => onOtherDeductionName(event.target.value)} placeholder="Nhập lý do trước khi nhập số phút" required /></>}
                        <div className="worker-deduction-input-row">
                            <input id={String(item.key)} className="worker-text-input worker-deduction-input" name={String(item.key)} value={deductions[item.key]} disabled={item.key === "__otherDeduction" && !String(form.otherDeductionName || "").trim()} onChange={(event) => onUpdateDeduction(item.key, event.target.value)} onBlur={() => onNormalizeDeduction(item.key)} inputMode="decimal" placeholder="Phút" autoComplete="off" />
                            <span className="worker-time-unit" aria-hidden="true">phút</span>
                        </div>
                        {item.key === "chinhMay" && (
                            <div className="worker-field-block worker-adjustment-count-inline">
                                <label className="worker-field-label" htmlFor="adjustmentCount">Số lần chỉnh máy</label>
                                <div className="worker-deduction-input-row">
                                    <input id="adjustmentCount" className="worker-text-input worker-deduction-input" type="number" min="0" inputMode="numeric" value={form.adjustmentCount || ""} onChange={(event) => setForm((current) => ({ ...current, adjustmentCount: event.target.value.replace(/\D/g, "") }))} placeholder="0" autoComplete="off" />
                                    <span className="worker-time-unit" aria-hidden="true">lần</span>
                                </div>
                            </div>
                        )}
                    </div>
                ))}
            </div>}
        </section>
    );
}
