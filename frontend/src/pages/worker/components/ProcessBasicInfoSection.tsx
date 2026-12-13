import { MachineDeductionSection, MachineDefectSection } from "./MachineDetailSections";
import MachineQuantitySection from "./MachineQuantitySection";
import { gcDefectOptions, gcDefectLabel } from "../gcDefectCatalogue";
import FirstKqdField from "./FirstKqdField";
import { isFirstKqdEnabled } from "./firstKqdEligibility";
import { MachineProductSelector, SingleMachineProductSelector } from "./MachineProductSelector";
import MachineReportCard from "./MachineReportCard";
import { WorkerOptionDropdown, WorkerTimeInput } from "./WorkerFormControls";
import { useEffect, useState, type ChangeEvent, type Dispatch, type SetStateAction } from "react";
import AutocompleteInput from "../../../components/common/AutocompleteInput";
import type { AutocompleteOption } from "../../../components/common/AutocompleteInput";
import type { MachineOption, ProductStandardOption } from "../../../services/masterDataService";
import AppIcon from "../../../components/common/AppIcon";
import type { DeductionKey, FormState, MachineLineState, NgKey, OperationMode, OperationType } from "../processPageConfig";
import { MAX_TOTAL_WORK_MINUTES } from "../processFormUtils";
import { getVisibleGcMachineOptions } from "../cutExecutionMode.js";

interface NgOption { key: NgKey; code: string; label: string; }
interface DeductionOption { key: DeductionKey; label: string; id?: number; code?: string; deduction_type_id?: number; deduction_name?: string; }
interface Props {
    machineHourWarnings?: Record<string,string>;
    processCode: string;
    form: FormState; setForm: Dispatch<SetStateAction<FormState>>; onFormChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => void;
    isCutLongProcess: boolean; isInspectionProcess: boolean; isCvkMode: boolean; setIsCvkMode: Dispatch<SetStateAction<boolean>>; operationType: OperationType; setOperationType: Dispatch<SetStateAction<OperationType>>; operationMode: OperationMode; setOperationMode: Dispatch<SetStateAction<OperationMode>>; cutExecutionMode: CutExecutionMode; setCutExecutionMode: Dispatch<SetStateAction<CutExecutionMode>>;
    usesMultiMachineLines: boolean; usesSingleMachine: boolean; productAutocompleteOptions: AutocompleteOption[]; getMachineProductAutocompleteOptions: (machineCode: string) => AutocompleteOption[]; productOptions: ProductStandardOption[]; machineAutocompleteOptions: AutocompleteOption[]; machineOptions?: MachineOption[]; loadingMasterData: boolean; machineCount: number; maxMachineCount: number; machineLines: MachineLineState[]; resizeMachineLines: (count: number) => void; updateMachineLine: (index: number, patch: Partial<MachineLineState>) => void; refreshMachineLineStandard: (index: number, machineCode: string, productCode: string) => Promise<void>; getMachineNgTotal: (line: MachineLineState) => number; activeNgOptions: NgOption[]; activeDeductionOptions: DeductionOption[]; toggleMachineDefect: (lineIndex: number, key: string) => void; updateMachineDefectValue: (lineIndex: number, key: string, value: string) => void;
}
const CVK_WORK_TYPES = [{ value: "XUATNHAP", label: "Xuất nhập" }, { value: "KTCD", label: "Kiểm tra công đoạn" }, { value: "TAIPP", label: "Tái phế phẩm" }] as const;
const normalizeDefectCode = (value: unknown): string => String(value ?? "").trim().toUpperCase();
type CutExecutionMode = "AUTO" | "NON_AUTO";
type LongExecutionMode = "MANUAL" | "MACHINE";

export default function ProcessBasicInfoSection({ machineHourWarnings, processCode, form, setForm, onFormChange, isCutLongProcess, isInspectionProcess, isCvkMode, setIsCvkMode, operationType, setOperationType, operationMode, setOperationMode, cutExecutionMode, setCutExecutionMode, usesMultiMachineLines, usesSingleMachine, productAutocompleteOptions, getMachineProductAutocompleteOptions, productOptions, machineAutocompleteOptions, machineOptions, loadingMasterData, machineCount, maxMachineCount, machineLines, resizeMachineLines, updateMachineLine, refreshMachineLineStandard, getMachineNgTotal, activeNgOptions, activeDeductionOptions, toggleMachineDefect, updateMachineDefectValue }: Props) {
    const [longExecutionMode, setLongExecutionMode] = useState<LongExecutionMode>(operationMode === "MACHINE" ? "MACHINE" : "MANUAL");
    const [openMachineDeductionIndex, setOpenMachineDeductionIndex] = useState<number | null>(null);
    const [openMachineNgIndex, setOpenMachineNgIndex] = useState<number | null>(null);
    const isMaiStyleProcess = ["MAI", "DO", "CAN"].includes(String(processCode || "").trim().toUpperCase());
    const isCanProcess = String(processCode || "").trim().toUpperCase() === "CAN";
    const isEpProcess = String(processCode || "").trim().toUpperCase() === "EP";
    const isCanEpProcess = isCanProcess || isEpProcess;
    const isMachineNgEditableProcess = ["MAI", "DO", "CAN", "EP"].includes(String(processCode || "").trim().toUpperCase());
    useEffect(() => { if (!isCutLongProcess || operationType !== "CUT") return; if (operationMode !== "MACHINE") setOperationMode("MACHINE"); }, [isCutLongProcess, operationType, operationMode, setOperationMode]);
    useEffect(() => { if (operationType !== "LONG") return; setLongExecutionMode(operationMode === "MACHINE" ? "MACHINE" : "MANUAL"); }, [operationMode, operationType]);

    // Cắt/Lồng + Máy: OK/NG của người luôn là tổng OK/NG của toàn bộ máy.
    // Đồng thời chạy khi mở form sửa để không giữ lại số tổng cũ/hard-code từ báo cáo.
    useEffect(() => {
        if (!isCutLongProcess || operationMode !== "MACHINE") return;
        const totalOk = machineLines.reduce((sum, line) => sum + Math.max(0, Number(line.okQuantity) || 0), 0);
        const totalNg = machineLines.reduce((sum, line) => sum + Math.max(0, Number(line.ngQuantity) || 0), 0);
        const totalOutput = totalOk + totalNg;
        setForm((prev) => {
            const nextOk = String(Math.trunc(totalOk));
            const nextNg = String(Math.trunc(totalNg));
            const nextOutput = String(Math.trunc(totalOutput));
            if (prev.ttOk === nextOk && prev.ttNg === nextNg && prev.actualOutput === nextOutput) return prev;
            return { ...prev, ttOk: nextOk, ttNg: nextNg, actualOutput: nextOutput };
        });
    }, [isCutLongProcess, operationMode, machineLines, setForm]);

    const setProduct = (value: string) => { const selectedProduct = productOptions.find((item) => item.product_code.trim().toLowerCase() === value.trim().toLowerCase()); setForm((prev) => ({ ...prev, productName: value, standardOutput: selectedProduct ? String(Number(selectedProduct.standard_output)) : "" })); };
    const handleCvkSelect = () => { setIsCvkMode(true); setForm((prev) => ({ ...prev, workType: "CVK", productName: "", standardOutput: "0", actualOutput: "0", ttOk: "0", ttNg: "0" })); setOperationType("LONG"); setOperationMode("MANUAL"); setLongExecutionMode("MANUAL"); };
    const handleOperationTypeChange = (nextType: OperationType) => { setIsCvkMode(false); setForm((prev) => ({ ...prev, workType: "", productName: "" })); setOperationType(nextType); if (nextType === "CUT") { setOperationMode("MACHINE"); setCutExecutionMode("AUTO"); setLongExecutionMode("MACHINE"); return; } setOperationMode("MANUAL"); setCutExecutionMode("AUTO"); setLongExecutionMode("MANUAL"); };
    const handleLongExecutionModeChange = (mode: LongExecutionMode) => { setLongExecutionMode(mode); setOperationMode(mode === "MANUAL" ? "MANUAL" : "MACHINE"); };
    const visibleGcMachineOptions = getVisibleGcMachineOptions(machineAutocompleteOptions, operationType, cutExecutionMode);
    const visibleMachineOptions = isCutLongProcess ? visibleGcMachineOptions : machineAutocompleteOptions;
    const hasSharedGcMachine = isCutLongProcess && machineLines.some((line) => {
        const selected = (machineOptions || []).find((machine) => String(machine.machine_code).trim().toUpperCase() === String(line.machineCode || "").trim().toUpperCase());
        return Number(selected?.max_workers_per_machine) === 2;
    });
    const visibleNgOptions = activeNgOptions;
    const getDefectDisplayLabel = (item: NgOption): string => { if (item.key === "__otherNg") return "NG khác"; if (isCutLongProcess) return gcDefectLabel(item); const code = normalizeDefectCode(item.code); const label = String(item.label ?? "").trim(); if (!code) return label; if (label.toUpperCase().startsWith(`${code} `) || label.toUpperCase().startsWith(`${code} —`)) return label; return `${code} — ${label}`; };
    // Worker chỉ nhập "Thời gian chạy thực tế" (line.hours/line.minutes) và "Thời gian trừ"
    // (line.deductions, qua danh sách loại trừ giờ). "Tổng thời gian" không còn là input
    // trực tiếp: hệ thống luôn tự tính = thực tế + trừ, giống logic đã dùng ở
    // ProcessTimeDeductionSection.tsx cho báo cáo không có máy.
    const getMachineActualMinutes = (line: MachineLineState): number => (Number(line.hours) || 0) * 60 + (Number(line.minutes) || 0);
    const getMachineDeductionMinutes = (line: MachineLineState): number => Object.values(line.deductions || {}).reduce((sum, value) => sum + Math.max(0, Number(value) || 0), 0);
    const formatMachineHours = (minutes: number): string => (Math.max(0, minutes) / 60).toLocaleString("vi-VN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    const updateMachineActualHours = (lineIndex: number, rawValue: string) => {
        const line = machineLines[lineIndex];
        if (!line) return;
        const value = rawValue.replace(/\D/g, "");
        if (value !== "" && Number(value) > 12) return;
        const hours = Number(value) || 0;
        const deductionMinutes = getMachineDeductionMinutes(line);
        const currentMinutes = hours === 12 ? 0 : Math.min(59, Number(line.minutes) || 0);
        if (hours * 60 + currentMinutes + deductionMinutes > MAX_TOTAL_WORK_MINUTES) return;
        updateMachineLine(lineIndex, { hours: value, minutes: hours === 12 ? "0" : line.minutes });
    };
    const updateMachineActualMinutes = (lineIndex: number, rawValue: string) => {
        const line = machineLines[lineIndex];
        if (!line) return;
        const value = rawValue.replace(/\D/g, "");
        if (value !== "" && Number(value) > 59) return;
        const hours = Number(line.hours) || 0;
        const minutes = Number(value) || 0;
        const deductionMinutes = getMachineDeductionMinutes(line);
        if (hours === 12 && minutes > 0) return;
        if (hours * 60 + minutes + deductionMinutes > MAX_TOTAL_WORK_MINUTES) return;
        updateMachineLine(lineIndex, { minutes: value });
    };
    const toggleMachineDeduction = (lineIndex: number, key: DeductionKey, checked: boolean) => {
        const line = machineLines[lineIndex];
        if (!line) return;
        const selected = checked
            ? Array.from(new Set([...(line.selectedDeductions || []), key]))
            : (line.selectedDeductions || []).filter((item) => item !== key);
        const deductions = { ...(line.deductions || {}) };
        if (checked) deductions[key] = deductions[key] || "";
        else delete deductions[key];
        const totalMinutes = Object.values(deductions).reduce((sum, value) => sum + Math.max(0, Number(value) || 0), 0);
        updateMachineLine(lineIndex, {
            selectedDeductions: selected,
            deductions,
            adjustmentMinutes: String(totalMinutes),
        });
    };
    const updateMachineDeduction = (lineIndex: number, key: DeductionKey, rawValue: string) => {
        const line = machineLines[lineIndex];
        if (!line) return;
        const value = rawValue.replace(/\D/g, "");
        const actualMinutes = getMachineActualMinutes(line);
        const otherMinutes = Object.entries(line.deductions || {})
            .filter(([itemKey]) => itemKey !== key)
            .reduce((sum, [, raw]) => sum + Math.max(0, Number(raw) || 0), 0);
        if (value !== "" && actualMinutes + otherMinutes + Number(value) > MAX_TOTAL_WORK_MINUTES) return;
        const deductions = { ...(line.deductions || {}), [key]: value };
        const totalMinutes = Object.values(deductions).reduce((sum, item) => sum + Math.max(0, Number(item) || 0), 0);
        updateMachineLine(lineIndex, {
            deductions,
            adjustmentMinutes: String(totalMinutes),
        });
    };

    const cvkWorkerInlineStyle = <style className="cvk-worker-inline-style">{".worker-time-grid:not(.machine-worker-time-grid){display:grid!important;grid-template-columns:minmax(0,1.7fr) repeat(2,minmax(0,1fr))!important;gap:10px!important;align-items:stretch!important}.worker-time-grid:not(.machine-worker-time-grid)>.worker-time-item{min-width:0!important;width:auto!important;grid-column:auto!important}@media(max-width:700px){.worker-time-grid:not(.machine-worker-time-grid){grid-template-columns:minmax(0,1fr)!important}}"}{`.worker-operation-type-row{grid-template-columns:repeat(3,minmax(0,1fr))}.worker-operation-type-row button{width:100%;min-width:0}.worker-operation-type-row button::before,.worker-operation-type-row button::after{content:none!important;display:none!important}.worker-cvk-entry{display:grid;gap:12px}.worker-cvk-note textarea{width:100%;min-height:84px;resize:vertical;box-sizing:border-box;border:1px solid #c9dbf2;border-radius:10px;padding:10px 12px;font:inherit;color:inherit;background:#fff;outline:none}.worker-cvk-note textarea:focus{border-color:#4f94e8;box-shadow:0 0 0 2px rgba(79,148,232,.12)}`}</style>;
    return <section className="worker-form-card worker-form-card-basic">
        {processCode.toUpperCase()==="XLBV" && <div className="worker-basic-grid" data-testid="xlbv-mapping-fields">
          <label>Phân loại công việc<select className="worker-text-input" value={form.xlbvClassification??""} onChange={e=>setForm(current=>({...current,xlbvClassification:e.target.value}))}><option value="">Chọn phân loại</option><option value="DIRECT">Trực tiếp</option><option value="INDIRECT">Gián tiếp</option><option value="OUTSIDE">Gia công ngoài</option></select></label>
          <label>Giờ tính kế hoạch L (giờ)<input className="worker-text-input" type="number" min="0" step="any" value={form.xlbvEligibleHours??""} onChange={e=>setForm(current=>({...current,xlbvEligibleHours:e.target.value}))}/></label>
          <label>Nội dung công việc<input className="worker-text-input" value={form.xlbvDescription??""} onChange={e=>setForm(current=>({...current,xlbvDescription:e.target.value}))}/></label>
          <div>Giờ công K: {form.actualHours||"0"} giờ {form.actualMinutes||"0"} phút; hệ số I: {form.trainingPercent||"—"}% (server xác nhận)</div>
        </div>}
        {cvkWorkerInlineStyle}
        <div className="worker-card-heading"><div className="worker-card-step">02</div><div><h2 className="worker-card-title"><span><AppIcon name="checklist" size={15} /></span> Sản phẩm &amp; máy</h2></div></div>
        <div className="worker-basic-grid">
            <div className="worker-field-block worker-field-full worker-shift-block"><label className="worker-field-label">Ca làm việc <em>*</em></label><div className="worker-shift-list">{["A", "B", "C", "D"].map((shift) => <label key={shift} className="worker-shift-item"><input type="radio" name="shift" value={shift} checked={form.shift === shift} onChange={onFormChange} /><span>{shift}</span></label>)}</div></div>
            {isCutLongProcess && <div className="worker-mode-panel worker-field-full"><div className="worker-mode-group"><div className="worker-mode-label">Loại gia công</div><div className="worker-choice-row worker-operation-type-row"><button type="button" className={operationType === "CUT" && !isCvkMode ? "active" : ""} onClick={() => handleOperationTypeChange("CUT")}>Cắt</button><button type="button" className={operationType === "LONG" && !isCvkMode ? "active" : ""} onClick={() => handleOperationTypeChange("LONG")}>Lồng</button><button type="button" className={isCvkMode ? "active" : ""} onClick={handleCvkSelect}>Công việc khác</button></div></div>{!isCvkMode && <div className="worker-mode-group worker-execution-mode-group"><div className="worker-mode-label">Hình thức thực hiện</div>{operationType === "CUT" ? <div className="worker-choice-row"><button type="button" className={cutExecutionMode === "AUTO" ? "active" : ""} onClick={() => { setCutExecutionMode("AUTO"); setOperationMode("MACHINE"); }}>Tự động</button><button type="button" className={cutExecutionMode === "NON_AUTO" ? "active" : ""} onClick={() => { setCutExecutionMode("NON_AUTO"); setOperationMode("MACHINE"); }}>Không tự động</button></div> : <div className="worker-choice-row"><button type="button" className={longExecutionMode === "MANUAL" ? "active" : ""} onClick={() => handleLongExecutionModeChange("MANUAL")}>Tay</button><button type="button" className={longExecutionMode === "MACHINE" ? "active" : ""} onClick={() => handleLongExecutionModeChange("MACHINE")}>Máy</button></div>}</div>}</div>}
            {isInspectionProcess && <div className="worker-mode-panel worker-field-full"><div className="worker-mode-group"><div className="worker-mode-label">Hình thức kiểm tra</div><div className="worker-choice-row"><button type="button" className={operationMode === "MANUAL" ? "active" : ""} onClick={() => setOperationMode("MANUAL")}>Tay</button><button type="button" className={operationMode === "MACHINE" ? "active" : ""} onClick={() => setOperationMode("MACHINE")}>Máy</button></div></div></div>}
            {isCvkMode ? <div className="worker-cvk-entry worker-field-full"><div className="worker-selection-card"><div className="worker-selection-heading"><div><strong>Công việc</strong><span className="worker-required">*</span></div><span className="worker-selection-count">{CVK_WORK_TYPES.length} công việc</span></div><AutocompleteInput id="cvkWorkType" label="Công việc" selectOnly value={String(form.workType || "").toUpperCase() === "CVK" ? "" : String(form.workType || "")} options={CVK_WORK_TYPES} placeholder="Nhập hoặc chọn công việc" required disabled={loadingMasterData} emptyMessage="Chưa có danh sách công việc" onChange={(value) => setForm((prev) => ({ ...prev, workType: value, productName: "", standardOutput: "0", actualOutput: "0", ttOk: "0", ttNg: "0" }))} onSelect={(option) => setForm((prev) => ({ ...prev, workType: option.value, productName: "", standardOutput: "0", actualOutput: "0", ttOk: "0", ttNg: "0" }))} /></div><div className="worker-cvk-note"><label className="worker-field-label" htmlFor="cvkNote">Ghi chú</label><textarea id="cvkNote" name="note" rows={3} value={form.note || ""} onChange={onFormChange} placeholder="Nhập ghi chú cho công việc CVK (nếu có)" /></div></div> : !usesMultiMachineLines && !usesSingleMachine && <div className="worker-selection-card worker-field-full"><div className="worker-selection-heading"><div><strong>Mã sản phẩm</strong><span className="worker-required">*</span></div><span className="worker-selection-count">{productAutocompleteOptions.length} mã</span></div><AutocompleteInput id="productName" label="Mã sản phẩm" value={form.productName} options={productAutocompleteOptions} placeholder={loadingMasterData ? "Đang tải danh mục sản phẩm…" : "Nhập hoặc chọn mã sản phẩm"} required disabled={loadingMasterData} emptyMessage="Danh mục sản phẩm đang trống. Hệ thống sẽ tự tải lại dữ liệu danh mục." onChange={setProduct} onSelect={(option) => setProduct(option.value)} /></div>}
            {usesMultiMachineLines ? <div className="worker-machine-workspace worker-field-full"><div className="worker-selection-heading"><div><strong>{isCutLongProcess ? "Danh sách máy & sản phẩm" : `Danh sách máy ${String((machineOptions as Array<{ process_code?: string; process_name?: string }> | undefined)?.[0]?.process_name || "").trim() || "sản xuất"} & sản phẩm`}</strong></div>{<label className="worker-machine-count"><span>{isCanEpProcess ? "Số công việc" : "Số máy"}</span><select value={machineCount} onChange={(event) => resizeMachineLines(Number(event.target.value))}>{Array.from({ length: maxMachineCount }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{count}</option>)}</select></label>}</div>{isCutLongProcess && <div className="worker-machine-policy-note">Máy thường và máy dùng chung được phân biệt bằng cấu hình danh mục; cờ tự động không xác định khả năng dùng chung.</div>}{hasSharedGcMachine && <div className="worker-machine-policy-note">Giờ tham gia được ghi theo khoảng thời gian để kiểm tra bàn giao và giới hạn số người đồng thời.</div>}<div className="machine-lines-list">{machineLines.map((line, index) => <MachineReportCard key={index} line={line} index={index}><MachineProductSelector line={line} index={index} visibleMachineOptions={visibleMachineOptions} loadingMasterData={loadingMasterData} processCode={processCode} isMaiStyleProcess={isMaiStyleProcess} isCanProcess={isCanProcess} getMachineProductAutocompleteOptions={getMachineProductAutocompleteOptions} updateMachineLine={updateMachineLine} refreshMachineLineStandard={refreshMachineLineStandard} /><div className="machine-data-grid"><div>
<div className="machine-section-title">{isMaiStyleProcess ? "Thời gian chạy máy" : isCanProcess ? "Thời gian cán" : isEpProcess ? "Thời gian sản xuất" : "Thời gian & thời gian trừ"}</div>
<div className="worker-time-grid machine-worker-time-grid">
<div className="worker-time-item" data-worker-time="machine-actual">
<label>Thời gian chạy thực tế <span className="worker-time-required">*</span></label>
<WorkerTimeInput machine hours={line.hours} minutes={line.minutes} minutesDisabled={Number(line.hours) >= 12 || getMachineActualMinutes(line) + getMachineDeductionMinutes(line) >= MAX_TOTAL_WORK_MINUTES} onHoursChange={value => updateMachineActualHours(index, value)} onMinutesChange={value => updateMachineActualMinutes(index, value)} />

</div>
<div className="worker-time-item worker-time-computed" data-worker-time="machine-deduction">
<label>{isMaiStyleProcess ? "Thời gian dừng máy" : isEpProcess ? "Thời gian trừ giờ" : "Thời gian trừ"}</label>
<div className="worker-time-value-with-unit"><input data-worker-time-value="machine-deduction" value={formatMachineHours(getMachineDeductionMinutes(line))} readOnly aria-readonly="true" /><span>giờ</span></div>
</div>
<div className="worker-time-item worker-time-computed" data-worker-time="machine-total" title={machineHourWarnings?.[String(line.machineCode || "").trim().toUpperCase()]} style={machineHourWarnings?.[String(line.machineCode || "").trim().toUpperCase()] ? {backgroundColor:"#fff0b8",border:"1px solid #e3ad20"} : undefined}>
<label>Tổng thời gian</label>
<div className="worker-time-value-with-unit"><input data-worker-time-value="machine-total" value={formatMachineHours(getMachineActualMinutes(line) + getMachineDeductionMinutes(line))} readOnly aria-readonly="true" /><span>giờ</span></div>
</div>

</div>
{(processCode === "GC" || isCanEpProcess) && <div className="worker-time-grid machine-worker-time-grid" data-gc-participation-interval={processCode === "GC" ? index : undefined} data-can-participation-interval={isCanProcess ? index : undefined} data-ep-participation-interval={isEpProcess ? index : undefined}>
<label className="worker-field-label">Bắt đầu tham gia máy<input type="time" required value={line.participationStart} onChange={event => updateMachineLine(index, { participationStart: event.target.value })} /></label>
<label className="worker-field-label">Kết thúc tham gia máy<input type="time" required value={line.participationEnd} onChange={event => updateMachineLine(index, { participationEnd: event.target.value })} /></label>
{isCanEpProcess && <p className="worker-field-hint">Mỗi khoảng tham gia một báo cáo. Nếu kết thúc qua nửa đêm, chọn giờ kết thúc của ngày hôm sau.</p>}
</div>}
<MachineQuantitySection decimal={isCanProcess} ok={line.okQuantity} ng={line.ngQuantity} ngEditable={isMachineNgEditableProcess} onOkChange={(event) => updateMachineLine(index, { okQuantity: isCanProcess ? event.target.value : event.target.value.replace(/\D/g, "") })} onNgChange={(event) => updateMachineLine(index, { ngQuantity: isCanProcess ? event.target.value : event.target.value.replace(/\D/g, "") })} />
{isCutLongProcess && processCode.trim().toUpperCase() === "GC" && operationType === "LONG" && !isCvkMode && isFirstKqdEnabled(line.productCode, productOptions) && <FirstKqdField value={line.kqdFirst ?? ""} onChange={value => updateMachineLine(index, { kqdFirst: value })} machineTotal={Number(line.okQuantity || 0) + Number(line.ngQuantity || 0)} />}
<div className="machine-detail-dropdown-row"><div className="machine-detail-dropdown-item"><WorkerOptionDropdown className="worker-dropdown-box machine-worker-deduction-box" open={openMachineDeductionIndex === index} onToggle={() => setOpenMachineDeductionIndex((current) => current === index ? null : index)} arrow="▼" title={isMaiStyleProcess ? "Thời gian dừng máy" : isEpProcess ? "⏱ Thời gian trừ giờ" : "⏱ Thời gian trừ"} summary={line.selectedDeductions?.length ? `${line.selectedDeductions.length} loại · ${formatMachineHours(getMachineDeductionMinutes(line))} giờ` : "Không có thời gian dừng máy"}>{() => <>{activeDeductionOptions.length === 0 ? <div className="worker-dropdown-empty" role="status">Chưa có loại thời gian trừ được cấu hình cho công đoạn này.</div> : activeDeductionOptions.map((item) => (
<label key={item.key} className="worker-dropdown-option">
<input type="checkbox" checked={line.selectedDeductions?.includes(item.key) || false} onChange={(event) => toggleMachineDeduction(index, item.key, event.target.checked)} />
<span>{item.label}</span>
</label>
))}</>}</WorkerOptionDropdown>
</div><div className="machine-detail-dropdown-item"><WorkerOptionDropdown className="worker-dropdown-box machine-worker-ng-box" open={openMachineNgIndex === index} onToggle={() => setOpenMachineNgIndex((current) => current === index ? null : index)} title="Chi tiết lỗi NG" summary={getMachineNgTotal(line) > 0 ? `${line.selectedDefects.length} loại · ${getMachineNgTotal(line)} NG` : "Không có NG"}>{() => <>{(isCutLongProcess ? gcDefectOptions(visibleNgOptions, operationType, line.selectedDefects) : visibleNgOptions).length === 0 ? <div className="worker-dropdown-empty" role="status">Chưa có loại lỗi NG được cấu hình cho công đoạn này.</div> : (isCutLongProcess ? gcDefectOptions(visibleNgOptions, operationType, line.selectedDefects) : visibleNgOptions).map((item) => (
<label key={item.key} className="worker-dropdown-option">
<input type="checkbox" className="worker-ng-checkbox" checked={line.selectedDefects.includes(item.key)} onChange={() => toggleMachineDefect(index, item.key)} />
<span>{getDefectDisplayLabel(item)}</span>
</label>
))}</>}</WorkerOptionDropdown>
</div></div>
<div className="machine-detail-values-row">
<MachineDeductionSection line={line} index={index} isMaiStyleProcess={isMaiStyleProcess} activeDeductionOptions={activeDeductionOptions} updateMachineLine={updateMachineLine} updateMachineDeduction={updateMachineDeduction} />
<MachineDefectSection decimal={isCanProcess} line={line} index={index} visibleNgOptions={isCutLongProcess ? gcDefectOptions(visibleNgOptions, operationType, line.selectedDefects) : visibleNgOptions} getDefectDisplayLabel={getDefectDisplayLabel} updateMachineLine={updateMachineLine} updateMachineDefectValue={updateMachineDefectValue} />
</div></div></div></MachineReportCard>)}</div></div> : usesSingleMachine ? <div className="worker-machine-single worker-field-full"><div className="worker-selection-heading"><div><strong>Máy &amp; sản phẩm</strong></div></div><SingleMachineProductSelector form={form} setForm={setForm} setProduct={setProduct} visibleMachineOptions={visibleMachineOptions} loadingMasterData={loadingMasterData} processCode={processCode} getMachineProductAutocompleteOptions={getMachineProductAutocompleteOptions} /><MachineQuantitySection decimal={isCanProcess} single ok={form.ttOk} ng={form.ttNg} onOkChange={(event) => { const value = isCanProcess ? event.target.value : event.target.value.replace(/\D/g, ""); setForm((prev) => ({ ...prev, ttOk: value, actualOutput: String(Math.max(0, Number(value) || 0) + Math.max(0, Number(prev.ttNg) || 0)) })); }} /></div> : null}
        </div>
    </section>;
}
