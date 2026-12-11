import FirstKqdField from "./FirstKqdField";
import { WorkerOptionDropdown } from "./WorkerFormControls";
import { useEffect, useLayoutEffect, useState, type ChangeEvent, type Dispatch, type FocusEvent, type RefObject, type SetStateAction } from "react";
import type { FormState, NgKey, OperationMode } from "../processPageConfig";
import AppIcon from "../../../components/common/AppIcon";
import { isNoStandardLongWork } from "../productSuggestionRules";

interface NgOption { key: NgKey; code: string; label: string; }
interface Props {
    showFirstKqd?: boolean; onFirstKqdChange?: (value: string) => void;
    form: FormState; activeNgOptions: NgOption[]; selectedNg: NgKey[]; showNg: boolean; setShowNg: Dispatch<SetStateAction<boolean>>; ttOkInputRef?: RefObject<HTMLInputElement | null>;
    usesMultiMachineLines: boolean; operationMode: OperationMode; qualityLocked?: boolean; controlledTtOk?: boolean; formatIntegerDisplay: (value: string) => string;
    onTtOkChange: (event: ChangeEvent<HTMLInputElement>) => void; onNumberBlur: (event: FocusEvent<HTMLInputElement>) => void;
    onToggleNg: (key: NgKey, checked: boolean) => void; onNgValue: (key: NgKey, value: string) => void; onOtherNgName: (value: string) => void;
}
const normalizeCode = (value: unknown) => String(value ?? "").trim().toUpperCase();
const CVK_WORK_TYPES = new Set(["CVK", "XUATNHAP", "KTCD", "TAIPP"]);

export default function ProcessQualitySection({ showFirstKqd, onFirstKqdChange, form, activeNgOptions, selectedNg, showNg, setShowNg, ttOkInputRef, usesMultiMachineLines, operationMode, qualityLocked: qualityLockedProp, controlledTtOk = false, formatIntegerDisplay, onTtOkChange, onNumberBlur, onToggleNg, onNgValue, onOtherNgName }: Props) {
    // Keep hook order stable when the process or execution mode changes in-place.
    const shouldHide = CVK_WORK_TYPES.has(String(form.workType ?? "").trim().toUpperCase())
        || isNoStandardLongWork(form.productName)
        || usesMultiMachineLines;
    const qualityLocked = qualityLockedProp ?? usesMultiMachineLines;
    const hasCanonicalGcDefects = activeNgOptions.some((item) => /^(CAT|LONG)\d+$/.test(normalizeCode(item.code)));
    const [gcOperation, setGcOperation] = useState<"CUT" | "LONG">("CUT");
    useLayoutEffect(() => {
        if (shouldHide || !hasCanonicalGcDefects || typeof document === "undefined") return;
        const refresh = () => {
            const activeOperationButton = document.querySelector<HTMLElement>(".worker-mode-panel .worker-mode-group:first-child .worker-choice-row button.active");
            const nextOperation = activeOperationButton?.textContent?.trim() === "Lồng" ? "LONG" : "CUT";
            setGcOperation((current) => current === nextOperation ? current : nextOperation);
        };
        refresh();
        const observer = new MutationObserver(refresh);
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"], characterData: true });
        return () => observer.disconnect();
    }, [shouldHide, hasCanonicalGcDefects]);
    const visibleNgOptions = hasCanonicalGcDefects ? activeNgOptions.filter((item) => {
        const code = normalizeCode(item.code);
        return item.key === "__otherNg" || (gcOperation === "CUT" ? code.startsWith("CAT") : code.startsWith("LONG"));
    }) : activeNgOptions;
    useEffect(() => {
        if (shouldHide || qualityLocked || !hasCanonicalGcDefects) return;
        const visibleKeys = new Set(visibleNgOptions.map((item) => item.key));
        selectedNg.filter((key) => !visibleKeys.has(key)).forEach((key) => onToggleNg(key, false));
    }, [gcOperation, hasCanonicalGcDefects, qualityLocked, visibleNgOptions, selectedNg, onToggleNg, shouldHide]);
    if (shouldHide) return null;
    // XLBV workers need readable defect names; retain encoded labels for other processes.
    const getDisplayLabel = (item: NgOption) => {
        if (item.key === "__otherNg") return "NG khác";
        const code = String(item.code || "").trim();
        const label = String(item.label || "").trim();
        return /^XLBV_NG_\d+$/i.test(code) ? `${code} — ${label || code}` : (code || label);
    };
    return <section className="worker-form-card worker-quality-section">
        <h2 className="worker-card-title"><span><AppIcon name="sheet" size={20} /></span> {operationMode === "MACHINE" ? "Lỗi NG của máy" : "Báo cáo Chất lượng"}</h2>
        {operationMode !== "MACHINE" && <div className="worker-quality-summary">
            <div className="worker-quality-card ok"><label htmlFor="ttOk">{qualityLocked ? "OK của người (tổng các máy)" : "TT OK"}</label><input ref={ttOkInputRef} id="ttOk" name="ttOk" {...(controlledTtOk ? { value: form.ttOk } : { defaultValue: formatIntegerDisplay(form.ttOk) })} onChange={qualityLocked ? undefined : onTtOkChange} onInput={qualityLocked || controlledTtOk ? undefined : (event) => onTtOkChange(event as unknown as ChangeEvent<HTMLInputElement>)} onBlur={qualityLocked ? undefined : onNumberBlur} readOnly={qualityLocked} inputMode="numeric" autoComplete="off" /></div>
            <div className="worker-quality-card ng"><label htmlFor="ttNg">{qualityLocked ? "NG của người (tổng các máy)" : "TT NG"}</label><input id="ttNg" name="ttNg" value={formatIntegerDisplay(form.ttNg)} readOnly disabled={qualityLocked} /></div>
            <div className="worker-quality-card total-output"><label htmlFor="totalOutput">{qualityLocked ? "Sản lượng người" : "Tổng sản lượng"}</label><input id="totalOutput" value={formatIntegerDisplay(String((Number(form.ttOk) || 0) + (Number(form.ttNg) || 0)))} readOnly disabled={qualityLocked} aria-label="Tổng sản lượng bằng TT OK cộng TT NG" /><small>{qualityLocked ? "Tổng sản lượng thực tế của tất cả máy người này chạy" : "OK + NG"}</small></div>
        </div>}
        {showFirstKqd && onFirstKqdChange && <FirstKqdField value={form.kqdFirst ?? ""} onChange={onFirstKqdChange} disabled={qualityLocked} />}
        <WorkerOptionDropdown open={showNg} onToggle={() => setShowNg((prev) => !prev)} controls="worker-ng-options" title={operationMode === "MACHINE" ? "Chi tiết lỗi NG của máy" : qualityLocked ? "Tổng lỗi NG từ các máy" : "Lỗi NG"} summary={Number(form.ttNg || 0) > 0 ? `${selectedNg.length} loại · ${formatIntegerDisplay(form.ttNg)} NG` : "Không có NG"}>{() => <>{visibleNgOptions.length === 0 ? <div className="worker-dropdown-empty" role="status">Chưa có loại lỗi NG được cấu hình cho công đoạn này.</div> : visibleNgOptions.map((item) => <label key={item.key} className="worker-dropdown-option"><input type="checkbox" className="worker-ng-checkbox" style={{ width: 16, height: 16, minWidth: 16, maxWidth: 16, minHeight: 16, maxHeight: 16, flex: "0 0 16px", boxSizing: "border-box", margin: 0, padding: 0 }} checked={selectedNg.includes(item.key)} onChange={(event) => { if (!qualityLocked) onToggleNg(item.key, event.target.checked); }} disabled={qualityLocked} /><span>{getDisplayLabel(item)}</span></label>)}</>}</WorkerOptionDropdown>
        {selectedNg.length > 0 && <div className="worker-dynamic-grid worker-ng-grid">{visibleNgOptions.filter((item) => selectedNg.includes(item.key)).map((item) => <div key={item.key} className="worker-field-block"><label className="worker-field-label" htmlFor={String(item.key)}>{getDisplayLabel(item)}</label>{item.key === "__otherNg" && <><label className="worker-field-label" htmlFor="other-ng-name">Tên lỗi NG khác *</label><input id="other-ng-name" className="worker-text-input" type="text" maxLength={100} value={form.otherNgName || ""} onChange={(event) => onOtherNgName(event.target.value)} placeholder="Nhập tên lỗi trước khi nhập số lượng" required={!qualityLocked} disabled={qualityLocked} /></>}<input id={item.key} className="worker-text-input" name={item.key} disabled={qualityLocked || (item.key === "__otherNg" && !String(form.otherNgName || "").trim())} value={form[item.key]} onChange={(event) => { if (!qualityLocked) onNgValue(item.key, event.target.value); }} readOnly={qualityLocked} inputMode="numeric" autoComplete="off" /></div>)}</div>}
    </section>;
}
