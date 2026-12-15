import { buildApprovedGcDurationEdits } from "./workerReportGcDuration";
import { isXlbv, hydrateXlbv, validateXlbv } from "./xlbvFormContract";
import FirstKqdSummary from "../../components/common/FirstKqdSummary";
import { getStoredReportDeductions, mergeEditNgOptions, mergeEditDeductionOptions, mergeEditMachineOptions, mergeEditProductOptions } from "./workerReportEditOptions";
import MachineOutputSummary from "./components/MachineOutputSummary";
import type { ReactNode } from "react";
import { resolveCutExecutionMode } from "./cutExecutionMode.js";
import { getWorkerEditWindow, WORKER_EDIT_TIME_LIMIT_ENABLED, formatRemaining } from "./reportEditWindow";
import { validateMachineLines } from "./processPageValidation";
import { restoreCanParticipationTime } from "./processReportSubmission";
import { readK2Shortage, projectK2SingleMachine, k2EditActualHours, approvedInspectionQuantity, approvedInspectionNg, type K2NgOption } from "./k2FormContract";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type SetStateAction } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useToast } from "../../components/feedback/toastContext";
import { getReportById, updateReport, updateTempReport } from "../../services/productionService";
import { useMachineLineStandardLookup } from "./useMachineLineStandardLookup";
import type { ProductionReport } from "../../types/production";
import { getStoredUser } from "../../utils/authStorage";
import { getCanonicalProcessId } from "../../utils/processAccess";
import { getProcessCapabilities, usesMultiMachineLines as resolveMultiMachine, usesSingleMachine as resolveSingleMachine } from "./processPageDomain";
import { getWorkerDeclaredDefects } from "../../utils/workerDeclaredDefects";
import { detectIncompleteMachineData } from "../../utils/machineLinesIntegrity";
import { buildApprovedMachineNotePatch, isApprovedMachineReport } from "../../utils/approvedMachineEditPatch";
import { useProcessMasterData } from "./useProcessMasterData";
import { createEmptyMachineLine, getWorkerAllowedWorkDates, initialDeduction, initialForm, type DeductionState, type FormState, type MachineLineState, type NgKey } from "./processPageConfig";
import { buildProductionReportPayload } from "./processReportSubmission";
import { filterProductsForSelection, toProductAutocompleteOptions } from "./productSuggestionRules";
import { formatIntegerDisplay, MAX_TOTAL_WORK_MINUTES, parseFlexibleTime } from "./processFormUtils";
import { getMachineNgTotal, getMaxMachineCount, toggleMachineDefectLine, updateMachineDefectLine } from "./processMachineLines";
import ProcessWorkerHeader from "./components/ProcessWorkerHeader";
import ProcessBasicInfoSection from "./components/ProcessBasicInfoSection";
import ProcessQualitySection from "./components/ProcessQualitySection";
import { isFirstKqdEnabled } from "./components/firstKqdEligibility";
import ProcessTimeDeductionSection from "./components/ProcessTimeDeductionSection";
import GcGroupEditPanel from "./components/GcGroupEditPanel";

const n = (v: unknown) => Number(v || 0);
const s = (v: unknown) => String(v ?? "");
const hm = (value: number) => {
  const minutes = Math.max(0, Math.round(n(value) * 60));
  return { hours: String(Math.floor(minutes / 60)), minutes: String(minutes % 60) };
};
const dataFromReportGrindingMachine = (report: any): string => s(report?.extra_data?.grinding_machine_no);
const slug = (code?: string | null) => ({ GC: "cat-long", MAI: "mai", DO: "do", K1: "kiem-1", K2: "kiem-2", CAN: "can", EP: "ep", XLBV: "bavia", SX3: "sx3", CVK: "cvk" } as Record<string, string>)[s(code).trim().toUpperCase()] || "cat-long";

type ApprovedQuantityResult={ok:false;message:string}|{ok:true;edits:unknown[]};
function buildApprovedQuantityEdits(machineLines:MachineLineState[],sourceLines:any[],editNgOptions:ReturnType<typeof mergeEditNgOptions>,processCode:string,approvedK2Quantity:boolean):ApprovedQuantityResult{
      const edits = [];
      const can = processCode === 'CAN';
      const validQuantity = (raw:string) => (can ? /^\d+(?:\.\d{1,2})?$/ : /^\d+(?:\.0+)?$/).test(raw) && Number.isSafeInteger(Math.round(Number(raw)*(can?100:1)));
      for (const line of machineLines) {
        const raw = sourceLines.find((item: any) => Number(item.id) === Number(line.id));
        const ok = Number(line.okQuantity);
        if (approvedK2Quantity) {
          if (!raw || raw.machine_event_id != null || ok>2*Number(raw.standard_output)*Number(raw.machine_time_hours)+0.0001) {return {ok:false,message:"Dòng máy hoặc định mức không hợp lệ."};}
          try { edits.push(approvedInspectionQuantity(line,editNgOptions,true)); } catch (error) {return {ok:false,message:error instanceof Error ? error.message : "Chi tiết NG không hợp lệ"};}
          continue;
        }
        const defects = [];
        if (!raw || !validQuantity(line.okQuantity) || ok < 0) { return {ok:false,message:"OK phải là số nguyên không âm và dòng máy phải có định danh."}; }
        for (const key of line.selectedDefects) {
          const value = String(line.defects[key] ?? "");
          const option = editNgOptions.find((item: any) => item.key === key);
          if (!validQuantity(value) || !option?.id) { return {ok:false,message:"Chi tiết NG phải có mã lỗi và số nguyên không âm."}; }
          if (Number(value) > 0) defects.push({defect_type_id:Number(option.id),quantity:Number(value)});
        }
        const ng = can ? defects.reduce((sum,item)=>sum+Math.round(item.quantity*100),0)/100 : defects.reduce((sum,item)=>sum+item.quantity,0);
        if (ok+ng<=0 || ok>2*Number(raw.standard_output)*Number(raw.machine_time_hours)+0.0001) { return {ok:false,message:"Sản lượng phải lớn hơn 0 và OK không vượt 200% định mức máy."}; }
        edits.push({id:Number(line.id),ok_quantity:ok,ng_quantity:ng,actual_quantity:can ? (Math.round(ok*100)+Math.round(ng*100))/100 : ok+ng,defects});
      }
      if (!edits.length || edits.length !== sourceLines.length) {return {ok:false,message:"Thiếu dòng máy, vui lòng tải lại báo cáo."};}

      return {ok:true,edits};
}
// Reconcile saved details without overwriting an intentionally changed total.
function reconcileEditDeductions(report:any,payload:any,k2WorkbookMode:string,sourceDeductions:any[]):string|null{
      // Never silently erase historical deductions when the edit screen cannot
      // reconstruct their detail rows (e.g. a failed master-data request).
      const originalDeductionMinutes = Math.round(n(report.deduction_time) * 60);
      const submittedDeductionMinutes = Math.round(n(payload.deduction_time) * 60);
      let detailMinutes = (k2WorkbookMode === "K2" && payload.machine_lines?.length ? payload.machine_lines[0].deductions || [] : Array.isArray(payload.deductions) ? payload.deductions : [])
        .reduce((sum: number, item: any) => sum + Math.round(n(item.hours) * 60), 0);
      // Some historical reports retain valid deduction details in the API but
      // the editor's master-data mapping may not serialize them back to payload.
      // Preserve those exact persisted entries only when the deduction total
      // has not changed. Never invent a deduction category or overwrite edits.
      if (detailMinutes === 0 && submittedDeductionMinutes > 0 && sourceDeductions.length > 0) {
        const originalDetails = sourceDeductions.map((item: any) => ({
          deduction_type_id: Number(item.deduction_type_id) || undefined,
          deduction_code: s(item.deduction_code || item.code),
          deduction_name: s(item.deduction_name || item.name || item.label),
          hours: n(item.hours ?? item.deduction_hours ?? item.duration_hours),
        })).filter((item: any) => item.hours > 0);
        const originalDetailMinutes = originalDetails.reduce((sum: number, item: any) => sum + Math.round(item.hours * 60), 0);
        if (originalDetailMinutes > 0
          && Math.abs(originalDetailMinutes - submittedDeductionMinutes) <= 1
          && Math.abs(originalDetailMinutes - originalDeductionMinutes) <= 1) {
          payload.deductions = originalDetails;
          detailMinutes = originalDetailMinutes;
        }
      }
      if (originalDeductionMinutes > 0 && sourceDeductions.length === 0 && detailMinutes === 0) {
        return "Không tải được chi tiết khấu trừ của báo cáo cũ. Dữ liệu 1 giờ 20 phút (hoặc thời gian trừ đã lưu) vẫn được giữ nguyên; vui lòng tải lại báo cáo hoặc liên hệ quản lý. Không thể lưu khi thiếu chi tiết.";
      }
      if (Math.abs(submittedDeductionMinutes - detailMinutes) > 1) {
        return "Chi tiết khấu trừ chưa khớp tổng thời gian trừ. Vui lòng kiểm tra các mục khấu trừ trước khi lưu.";
      }

      return null;
}

function WorkerReportEditV2({ reportSupplement }: { reportSupplement?: (report: ProductionReport) => ReactNode } = {}) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [searchParams] = useSearchParams();
  // The app uses HashRouter: window.location.pathname is always "/", so the route must come from the router.
  const { pathname } = useLocation();
  const storedRole = s(getStoredUser()?.role).trim().toLowerCase();
  // Manager/Lead/Admin edits are never subject to the worker's 10-minute edit window.
  // Detect by route AND by the authenticated role so nested/legacy manager routes cannot fall back to worker rules.
  const managerRole = ["admin_ops", "manager", "lead", "admin", "manager1", "manager_1", "to_truong", "truong_nhom"].includes(storedRole);
  const managerRoute = managerRole || /^\/(manager|lead|admin)(?:\/|$)/i.test(pathname);
  // Detail and edit share this component, but only the dedicated edit route
  // owns an editable draft. CSS pointer-events alone does not disable inputs.
  const readOnly = !pathname.endsWith("/edit");
  const source = searchParams.get("source") === "approved" ? "approved" : "pending";
  const [report, setReport] = useState<any>(null);
  const [authorizedReportKey, setAuthorizedReportKey] = useState('');
  const reportKey = JSON.stringify([storedRole, id, source]);
  const originalUpdatedAtRef = useRef<string | null>(null);
  const [changeReason, setChangeReason] = useState("");
  const [form, setRawForm] = useState<FormState>(initialForm);
  // DEV-only tracing: preserve React's functional updater semantics. Never
  // substitute a DOM value or use a trace snapshot as submission authority.
  const traceEditQuantity = useCallback((stage: string, values: Record<string, unknown>) => {
    if (import.meta.env.DEV) window.dispatchEvent(new CustomEvent("ktc:edit-quantity-trace", { detail: { stage, ...values } }));
  }, []);
  const writeForm = useCallback((label: string, action: SetStateAction<FormState>) => {
    setRawForm(previous => {
      const next = typeof action === "function" ? action(previous) : action;
      traceEditQuantity("write:" + label, { before: previous.ttOk, after: next.ttOk });
      return next;
    });
  }, [traceEditQuantity]);
  const setForm = useCallback((action: SetStateAction<FormState>) => writeForm("child-or-other", action), [writeForm]);
  useEffect(() => {
    traceEditQuantity("mount", { route: pathname });
    return () => traceEditQuantity("unmount", { route: pathname });
  }, [pathname, traceEditQuantity]);
  useEffect(() => {
    traceEditQuantity("committed", { ttOk: form.ttOk });
  }, [form, traceEditQuantity]);
  const [deductions, setDeductions] = useState<DeductionState>(initialDeduction);
  const [selectedNg, setSelectedNg] = useState<NgKey[]>([]);
  const [selectedDeduction, setSelectedDeduction] = useState<string[]>([]);
  const [machineLines, setMachineLines] = useState<MachineLineState[]>([createEmptyMachineLine()]);
  const [extraData, setExtraData] = useState<Record<string, string>>({});
  const [operationType, setOperationType] = useState<"CUT" | "LONG">("CUT");
  const [cutExecutionMode, setCutExecutionMode] = useState<"AUTO" | "NON_AUTO">("AUTO");
  const [operationMode, setOperationMode] = useState<"MANUAL" | "MACHINE">("MANUAL");
  const [loading, setLoading] = useState(true);
  const [loadingMasterData, setLoadingMasterData] = useState(true);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState("");
  const [remaining, setRemaining] = useState(0);
  const [showNg, setShowNg] = useState(false);
  const [showDeduction, setShowDeduction] = useState(false);
  const [workType, setWorkType] = useState("Công việc khác");
  // ProcessBasicInfoSection toggles this from its operation-type / CVK buttons; without a real setter those handlers threw.
  const [isCvkMode, setIsCvkMode] = useState(false);

  const process = slug(report?.process_code);
  const capabilities = useMemo(() => getProcessCapabilities(process), [process]);
  const processId = getCanonicalProcessId(Number(report?.process_id) || 0, capabilities.processCode);
  const { machineOptions, productOptions, activeNgOptions, activeDeductionOptions, loadingMasterData: masterLoading } = useProcessMasterData(processId, capabilities.processCode, Boolean(report && authorizedReportKey === reportKey));
  useEffect(() => setLoadingMasterData(masterLoading), [masterLoading]);
  const updateLine = useCallback((index: number, patch: Partial<MachineLineState>) => setMachineLines((current) => current.map((line, i) => i === index ? { ...line, ...patch } : line)), []);
  const { refreshMachineLineStandard, invalidateMachineLineStandardRequests } = useMachineLineStandardLookup({
    processCode: capabilities.processCode, processId, workDate: form.workDate, updateMachineLine: updateLine,
  });
  const pendingStandardDateRef = useRef<string | null>(null);
  useEffect(() => {
    pendingStandardDateRef.current = null;
    invalidateMachineLineStandardRequests();
    setLoading(true);
  }, [id, source, invalidateMachineLineStandardRequests]);

  const sourceDefects = useMemo(() => getWorkerDeclaredDefects<any>(report), [report]);
  const sourceDeductions = useMemo(() => getStoredReportDeductions(report), [report]);
  const sourceLines = useMemo(() => Array.isArray(report?.machine_lines) ? report.machine_lines : Array.isArray(report?.machineLines) ? report.machineLines : [], [report]);

  const editNgOptions = useMemo(() => mergeEditNgOptions(activeNgOptions, [...sourceDefects, ...(Array.isArray(report?.__edit_machine_lines) ? report.__edit_machine_lines : sourceLines).flatMap((line: any) => Array.isArray(line.defects) ? line.defects : [])], capabilities.processCode === "GC"), [activeNgOptions, sourceDefects, sourceLines, report, capabilities.processCode]);

  const editDeductionOptions = useMemo(() => mergeEditDeductionOptions(activeDeductionOptions, sourceDeductions), [activeDeductionOptions, sourceDeductions]);

  const editMachineOptions = useMemo(() => mergeEditMachineOptions(machineOptions, sourceLines, report), [machineOptions, sourceLines, report]);

  const editProductOptions = useMemo(() => mergeEditProductOptions(productOptions, sourceLines, report), [productOptions, sourceLines, report]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const reportId = Number(id);
        if (!Number.isInteger(reportId) || reportId <= 0) throw new Error("ID báo cáo không hợp lệ.");
        const raw = await getReportById(reportId, managerRoute || readOnly ? source : "pending");
        const data: any = (raw as any)?.report || (raw as any)?.data || raw;
        if (!data) throw new Error("Không tìm thấy báo cáo.");
        if (!alive) return;
        originalUpdatedAtRef.current = source === "approved" ? (data.updated_at || null) : null;
        setReport(data);
        setAuthorizedReportKey(reportKey);
        const rawMachineLines = Array.isArray(data.machine_lines) ? data.machine_lines : Array.isArray(data.machineLines) ? data.machineLines : [];
        const isMachineReport = String(data.operation_mode || "").toUpperCase() === "MACHINE" || rawMachineLines.length > 0;
        const legacyMachine = s(data.machine_no).split(",").map((v) => v.trim()).filter(Boolean)[0] || "";
        const legacyProduct = s(data.product_name).split(",").map((v) => v.trim()).filter(Boolean)[0] || "";
        const editMachineLines = rawMachineLines.length ? rawMachineLines : (legacyMachine || legacyProduct ? [{ machine_code: legacyMachine, product_code: legacyProduct, machine_time_hours: data.actual_time, ok_quantity: data.tt_ok, ng_quantity: data.tt_ng, standard_output: data.standard_output }] : []);
        // Với báo cáo theo máy, machine_time_hours là tổng thời gian (thực tế + trừ giờ).
        // Các cột tổng hợp phải được tính lại từ từng dòng máy, không lấy các trường legacy
        // ở cấp báo cáo vì các trường đó có thể bằng 0 hoặc mang ý nghĩa gross khác nhau.
        const lineTimeTotals = rawMachineLines.reduce((totals: { gross: number; deduction: number }, line: any) => {
          const gross = Math.max(0, n(line.machine_time_hours));
          let deduction = Number(line.deduction_time_hours);
          if (!Number.isFinite(deduction) || deduction < 0) {
            const rawDeductions = Array.isArray(line.deductions_json) ? line.deductions_json
              : Array.isArray(line.deductions) ? line.deductions
              : (() => { try { return JSON.parse(line.deductions_json || "[]"); } catch { return []; } })();
            deduction = rawDeductions.reduce((sum: number, item: any) => sum + Math.max(0, n(item.minutes ?? item.deduction_minutes ?? n(item.hours) * 60)) / 60, 0);
          }
          totals.gross += gross;
          totals.deduction += Math.min(gross, Math.max(0, deduction));
          return totals;
        }, { gross: 0, deduction: 0 });
        const rawExtra = typeof data.extra_data === "string" ? (() => { try { return JSON.parse(data.extra_data); } catch { return {}; } })() : (data.extra_data || {});
        const kqdFirstRows = Array.isArray(rawExtra.gc_kqd_first_v1) ? rawExtra.gc_kqd_first_v1 : [];
        const k2F = readK2Shortage(s(data.process_code || (Number(data.process_id) === 5 ? "K2" : "")), rawExtra);
        const actual = hm(k2F !== null ? data.actual_time : isMachineReport && rawMachineLines.length ? lineTimeTotals.gross - lineTimeTotals.deduction : data.actual_time);
        const total = hm(k2F !== null ? data.total_time : isMachineReport && rawMachineLines.length ? lineTimeTotals.gross : data.total_time);
        const deduction = hm(k2F !== null ? data.deduction_time : isMachineReport && rawMachineLines.length ? lineTimeTotals.deduction : data.deduction_time);
        const firstLine = editMachineLines[0];
        const nextForm: FormState = {
          ...initialForm,
          ...hydrateXlbv(rawExtra),
          kqdFirst: s(kqdFirstRows.find((row: any) => !s(row.machine_code).trim() && s(row.product_code).trim().toUpperCase() === s(data.product_name).trim().toUpperCase())?.quantity),
          k2ShortageHours: k2F === null ? "" : String(k2F),
          k2WorkbookMode: k2F === null ? "" : "K2",
          workDate: s(data.work_date).slice(0, 10), shift: s(data.shift || "A"), workerCode: s(data.worker_code), workerName: s(data.full_name || data.worker_name),
          trainingPercent: s(data.training_percent_snapshot ?? data.training_percent ?? data.hv_percent ?? ""), machineNo: s(data.machine_no).split(",")[0].trim() || s(firstLine?.machine_code), productName: s(data.product_name).split(",")[0].trim() || s(firstLine?.product_code), standardOutput: s(data.standard_output), actualOutput: s(data.actual_output), ttOk: s(data.tt_ok), ttNg: s(data.tt_ng), totalTime: `${total.hours}:${total.minutes}`, actualTime: `${actual.hours}:${actual.minutes}`, actualHours: actual.hours, actualMinutes: actual.minutes, deductionTime: `${deduction.hours}:${deduction.minutes}`, adjustmentCount: s(data.extra_data?.adjustment_count ?? data.adjustment_count ?? ""), note: s(data.note || data.notes), k1DeductionWork: s(data.extra_data?.k1_deduction_work ?? data.extra_data?.deduction_work ?? ""), kqdDapLai: s(data.kqd_dap_lai), kqdTuot: s(data.kqd_tuot), voDoLong: s(data.vo_do_long), xuocDoLong: s(data.xuoc_do_long), congGay: s(data.cong_gay), xoay: s(data.xoay), khongDut: s(data.khong_dut), baviaHut: s(data.bavia_hut), ppcm: s(data.ppcm), loiCaoSu: s(data.loi_cao_su), ngKichThuoc: s(data.ng_kich_thuoc), catLem: s(data.cat_lem), executionMethod: s(data.extra_data?.execution_method || data.execution_method || "AUTO")
        };
        writeForm("report-hydration", nextForm);
        const normalizedOperation = s(data.operation_type || data.operation || "").trim().toUpperCase();
        setOperationType(normalizedOperation === "LONG" || normalizedOperation === "NEST" || normalizedOperation === "LÔNG" || normalizedOperation === "LỒNG" ? "LONG" : "CUT");
        const loadedMachineCode = s(firstLine?.machine_code || data.machine_no).trim().toUpperCase().replace(/^MÁY\s*/i, "");
        setCutExecutionMode(resolveCutExecutionMode(loadedMachineCode));
        setOperationMode(data.operation_mode === "MACHINE" || (Array.isArray(data.machine_lines) ? data.machine_lines.length : Array.isArray(data.machineLines) ? data.machineLines.length : 0) > 0 ? "MACHINE" : "MANUAL");
        const loadedWorkType = s(data.extra_data?.work_type || data.work_type || "");
         const resolvedWorkType = String(data.process_code || "").trim().toUpperCase() === "CVK" ? (loadedWorkType || "XUATNHAP") : loadedWorkType;
         setWorkType(resolvedWorkType);
         writeForm("report-work-type", (current) => ({ ...current, workType: resolvedWorkType }));
        setExtraData(Object.fromEntries(Object.entries(rawExtra).filter(([key, value]) => (typeof value === "string" || typeof value === "number") && key !== "adjustment_count" && key !== "work_type" && key !== "k2_shortage_hours" && key !== "gc_kqd_first_v1").map(([key, value]) => [key, value == null ? "" : String(value)])));
        setReport({ ...data, __edit_machine_lines: editMachineLines, __k2_shortage_hours: k2F, __gc_kqd_first_rows: kqdFirstRows });
      } catch (e: any) {
        if (alive) { setReport(null); setAuthorizedReportKey(''); setError(e?.response?.data?.message || e?.message || "Không tải được báo cáo."); }
      } finally { if (alive) setLoading(false); }
    };
    void load();
    return () => { alive = false; };
  }, [id, managerRoute, readOnly, source, writeForm, reportKey]);

  useEffect(() => {
    if (managerRoute) {
      setRemaining(Number.POSITIVE_INFINITY);
      return;
    }
    if (!report) return;
    const tick = () => setRemaining(getWorkerEditWindow(report).remainingMs);
    tick();
    if (!WORKER_EDIT_TIME_LIMIT_ENABLED) return;
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [report, managerRoute]);

  const findNgKey = useCallback((item: any) => /^CUSTOM_NG_/i.test(s(item.defect_code)) ? "__otherNg" : (editNgOptions.find((o: any) => Number(item.defect_type_id) > 0 && Number(o.id) === Number(item.defect_type_id)) || editNgOptions.find((o: any) => s(o.code).trim() && s(o.code).toUpperCase() === s(item.defect_code).toUpperCase()) || editNgOptions.find((o: any) => s(o.label).trim() === s(item.defect_name).trim()))?.key, [editNgOptions]);
  const findDeductionKey = useCallback((item: any) => /^CUSTOM_DED_/i.test(s(item.deduction_code)) ? "__otherDeduction" : editDeductionOptions.find((o: any) => Number(o.id) === Number(item.deduction_type_id) || (s(o.code).trim() && s(o.code).toUpperCase() === s(item.deduction_code).toUpperCase()) || s(o.label).trim() === s(item.deduction_name).trim())?.key, [editDeductionOptions]);

  useEffect(() => {
    if (!report) return;
    invalidateMachineLineStandardRequests();
    writeForm("catalogue-hydration", (current) => {
      const next = { ...current };
      const selected: string[] = [];
      sourceDefects.forEach((d: any) => { const key = findNgKey(d); if (key) { next[key] = s(d.quantity ?? 0); if (key === "__otherNg") next.otherNgName = s(d.defect_name); selected.push(key); } });
      setSelectedNg(selected);
      return next;
    });
    setMachineLines((Array.isArray(report?.__edit_machine_lines) ? report.__edit_machine_lines : sourceLines).map((line: any) => {
      const lineDefects = Array.isArray(line.defects) ? line.defects : [];
      const defects: Record<string, string> = {};
      const selectedDefects: string[] = [];
      lineDefects.forEach((d: any) => { const key = findNgKey(d); if (key) { defects[key] = s(d.quantity ?? 0); selectedDefects.push(key); } });
      // machine_time_hours lưu trong DB là "Tổng thời gian" (gross = thực tế + trừ).
      // Form chỉnh sửa hiển thị lại "Thời gian chạy thực tế" cho Worker, nên phải trừ
      // ngược deduction_time_hours ra trước khi đổ vào ô giờ/phút có thể chỉnh sửa.
      const rawLineDeductions = Array.isArray(line.deductions_json) ? line.deductions_json
        : Array.isArray(line.deductions) ? line.deductions
        : (() => { try { return JSON.parse(line.deductions_json || "[]"); } catch { return []; } })();
      const lineDeductions: DeductionState = { ...initialDeduction };
      const customNg = lineDefects.find((item: any) => /^CUSTOM_NG_/i.test(s(item.defect_code)));
      const customDeduction = rawLineDeductions.find((item: any) => /^CUSTOM_DED_/i.test(s(item.deduction_code)));
      const selectedLineDeductions: string[] = [];
      rawLineDeductions.forEach((d: any) => { const key = findDeductionKey(d); const minutes = d.minutes ?? d.deduction_minutes ?? n(d.hours) * 60; if (key) { (lineDeductions as any)[key] = String(Math.round(n(minutes))); selectedLineDeductions.push(key); } });
      const deductionTimeHours = n(line.deduction_time_hours);
      let actualTimeHours = Math.max(0, n(line.machine_time_hours) - deductionTimeHours);
      actualTimeHours = k2EditActualHours(report.__k2_shortage_hours ?? null, n(report.actual_time), actualTimeHours);
      const time = hm(actualTimeHours);
      return { ...createEmptyMachineLine(), kqdFirst: s((report.__gc_kqd_first_rows || []).find((row: any) => s(row.machine_code).trim().toUpperCase() === s(line.machine_code).trim().toUpperCase() && s(row.product_code).trim().toUpperCase() === s(line.product_code).trim().toUpperCase())?.quantity), id: line.id, otherNgName: s(customNg?.defect_name), otherDeductionName: s(customDeduction?.deduction_name), machineCode: s(line.machine_code), productCode: s(line.product_code), participationStart: [8,60002,7,60003].includes(Number(report.process_id)) || ["CAN","EP"].includes(String(report.process_code).toUpperCase()) ? restoreCanParticipationTime(line.participation_start_at) : s(line.participation_start_at).slice(11,16), participationEnd: [8,60002,7,60003].includes(Number(report.process_id)) || ["CAN","EP"].includes(String(report.process_code).toUpperCase()) ? restoreCanParticipationTime(line.participation_end_at) : s(line.participation_end_at).slice(11,16), grindingMachineNo: s(line.grinding_machine_no ?? dataFromReportGrindingMachine(report)), hours: time.hours, minutes: time.minutes, deductions: lineDeductions, selectedDeductions: selectedLineDeductions, adjustmentMinutes: s(line.adjustment_minutes ?? ""), adjustmentCount: s(line.adjustment_count ?? ""), okQuantity: s(line.ok_quantity ?? ""), ngQuantity: s(line.ng_quantity ?? ""), standardOutputPerHour: n(line.standard_output), standardTimeSeconds: line.standard_time_seconds ?? null, standardSource: line.standard_source || null, selectedDefects, defects, machineEventId: line.machine_event_id ?? null } as any;
    }));
    const existingOtherDeduction = sourceDeductions.find((item: any) => /^CUSTOM_DED_/i.test(s(item.deduction_code)));
    if (existingOtherDeduction) writeForm("catalogue-other-deduction", (current) => ({ ...current, otherDeductionName: s(existingOtherDeduction.deduction_name) }));
    setDeductions((current) => {
      const next: DeductionState = { ...current };
      const selected: string[] = [];
      sourceDeductions.forEach((d: any) => { const key = findDeductionKey(d); const minutes = d.minutes ?? d.deduction_minutes ?? n(d.hours) * 60; if (key) { next[key] = String(Math.round(n(minutes))); selected.push(key); } });
      setSelectedDeduction(selected);
      return next;
    });
  }, [report, sourceDefects, sourceDeductions, sourceLines, findNgKey, findDeductionKey, invalidateMachineLineStandardRequests, writeForm]);

  // Opening a report must retain its persisted standard snapshot. Only an
  // explicit date change refreshes all machine rows; selectors handle row edits.
  useEffect(() => {
    if (loading || loadingMasterData || pendingStandardDateRef.current !== form.workDate) return;
    pendingStandardDateRef.current = null;
    if (readOnly || (managerRoute && isApprovedMachineReport(source, operationMode))) return;
    machineLines.forEach((line, index) => {
      if (line.productCode.trim()) void refreshMachineLineStandard(index, line.machineCode, line.productCode);
    });
  }, [loading, loadingMasterData, form.workDate, machineLines, refreshMachineLineStandard, readOnly, managerRoute, source, operationMode]);

  const updateForm = (key: string, value: string) => {
    if (key === "workDate" && value !== form.workDate) {
      if (readOnly || (managerRoute && isApprovedMachineReport(source, operationMode))) return;
      invalidateMachineLineStandardRequests();
      pendingStandardDateRef.current = value;
      setMachineLines(current => current.map(line => line.productCode.trim()
        ? { ...line, standardOutputPerHour: 0, standardTimeSeconds: null, standardSource: null, standardLoading: true, standardError: "" }
        : line));
    }
    writeForm("field:" + key, (current) => ({ ...current, [key]: value }));
  };
  const onFormChange = (event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => updateForm(event.target.name || event.target.id, event.target.value);
  const toggleMachineDefect = (index: number, key: string) => setMachineLines((current) => current.map((line, i) => i === index ? toggleMachineDefectLine(line, key, undefined, capabilities.processCode) : line));
  const updateMachineDefectValue = (index: number, key: string, value: string) => setMachineLines((current) => current.map((line, i) => i === index ? updateMachineDefectLine(line, key, value, capabilities.processCode) : line));
  const machineCount = Math.max(1, machineLines.length);
  const maxMachineCount = getMaxMachineCount(capabilities.processCode, machineLines, editMachineOptions);
  const resizeMachineLines = (count: number) => {
    const nextCount = Math.max(1, Math.min(maxMachineCount, count));
    if (nextCount < machineCount) invalidateMachineLineStandardRequests(nextCount);
    setMachineLines(current => Array.from({ length: nextCount }, (_, i) => current[i] || createEmptyMachineLine()));
  };
  const usesMultiMachineLines = resolveMultiMachine(capabilities, operationMode);
  const usesSingleMachine = resolveSingleMachine(capabilities, operationMode);
  const machineAutocompleteOptions = editMachineOptions.map((m: any) => ({ value: s(m.machine_code), label: s(m.machine_code), workType: m.gc_work_type }));
  const getMachineProductOptions = (machineCode: string) => filterProductsForSelection({ products: editProductOptions, mode: "MACHINE", machineCode, machineOptions: editMachineOptions, useEncodedMachineSuffix: capabilities.processCode === "GC" });
  const getMachineProductAutocompleteOptions = (machineCode: string) => toProductAutocompleteOptions(getMachineProductOptions(machineCode));
  const syncDeductionTime = (next: DeductionState) => {
    const minutes = Object.values(next).reduce((sum, value) => sum + Math.max(0, Number(value) || 0), 0);
    writeForm("deduction-time", (current) => ({ ...current, deductionTime: `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}` }));
  };
  const toggleDeduction = (key: string, checked: boolean) => setSelectedDeduction((current) => checked ? Array.from(new Set([...current, key])) : current.filter((item) => item !== key));
  const updateDeduction = (key: string, value: string) => setDeductions((current) => { const next = { ...current, [key]: value.replace(/\D/g, "") }; syncDeductionTime(next); return next; });
  const normalizeDeduction = (key: string) => updateDeduction(key, String(Math.min(720, Math.max(0, Number(deductions[key] || 0)))));
  const warning = (message: string) => setError(message);

  // KQD is ordinary NG: actual output = TT OK + every NG (no KQD exclusion flag).
  const recalcQuality = (next: FormState) => {
    const totalNg = editNgOptions.reduce((sum: number, item: any) => sum + (next.k2WorkbookMode === "K2" && next.k2ShortageHours !== "" && ["TÁI ĐI CVN", "KQD"].includes(s(item.label).normalize("NFC").trim().toUpperCase()) ? 0 : Math.max(0, (capabilities.processCode === 'CAN' ? n(next[item.key]) : Math.trunc(n(next[item.key]))))), 0);
    const ok = Math.max(0, capabilities.processCode === 'CAN' ? n(next.ttOk) : Math.trunc(n(next.ttOk)));
    const can = capabilities.processCode === 'CAN';
    return { ...next, ttNg: String(can ? Math.round(totalNg * 100) / 100 : totalNg), actualOutput: String(can ? (Math.round(ok * 100) + Math.round(totalNg * 100)) / 100 : ok + totalNg) };
  };
  const toggleNg = (key: NgKey, checked: boolean) => setSelectedNg((current) => checked ? Array.from(new Set([...current, key])) : current.filter((item) => item !== key));
  const updateNg = (key: NgKey, value: string) => writeForm("ng:" + key, (current) => recalcQuality({ ...current, [key]: capabilities.processCode === "CAN" ? value : value.replace(/\D/g, "") }));

  const onTtOkChange = (event: ChangeEvent<HTMLInputElement>) => {
    const ttOk = capabilities.processCode === "CAN" ? event.target.value : event.target.value.replace(/\D/g, "");
    traceEditQuantity("input", { ttOk });
    writeForm("tt-ok-input", (current) => recalcQuality({ ...current, ttOk }));
  };
  const onNumberBlur = () => {
    // The controlled field already committed its value through onChange.
  };

  const approvedK2Quantity = managerRoute && source === "approved" && operationMode === "MACHINE" && capabilities.processCode === "K2" && form.k2WorkbookMode === "K2";
  const approvedMaiDoQuantity = managerRoute && source === "approved" && operationMode === "MACHINE" && (["MAI","DO","CAN"].includes(capabilities.processCode) || approvedK2Quantity);
  const approvedLineNg = (line: MachineLineState) => approvedK2Quantity ? approvedInspectionNg(line, editNgOptions, true) : getMachineNgTotal(line);
  const approvedMachineNoteOnly = isApprovedMachineReport(source, operationMode) && managerRoute && !approvedMaiDoQuantity;
  const isK1Report = Number(report?.process_id) === 4;
  const approvedGcDuration=approvedMachineNoteOnly&&capabilities.processCode==="GC";
  const gcGroupId=(()=>{try{const extra=typeof report?.extra_data==="string"?JSON.parse(report.extra_data):report?.extra_data;return typeof extra?.gc_group_request_id==="string"?extra.gc_group_request_id:"";}catch{return "";}})();
  const [groupSaved,setGroupSaved]=useState(false);
  const save = async () => {
    if (!report || readOnly || savingRef.current || groupSaved) return;
    if (!managerRoute && !getWorkerEditWindow(report).editable) { setError("Báo cáo không còn ở trạng thái được phép sửa."); return; }
    if (source === "pending" && !report.updated_at) { setError("Thiếu phiên bản báo cáo. Vui lòng tải lại trước khi sửa."); return; }
    setError("");
    const incompleteMessage = detectIncompleteMachineData(report);
    if (incompleteMessage) { setError(incompleteMessage); return; }
    if (managerRoute && source === "approved" && !changeReason.trim()) {
      setError("Vui lòng nhập lý do chỉnh sửa báo cáo đã duyệt.");
      return;
    }
    if (source === "approved" && !originalUpdatedAtRef.current && managerRoute) {
      setError("Không thể lưu vì thiếu thông tin phiên bản cập nhật của báo cáo đã duyệt. Vui lòng tải lại dữ liệu.");
      return;
    }
    let payload: any;
    if (approvedMaiDoQuantity) {
      const result = buildApprovedQuantityEdits(machineLines, sourceLines, editNgOptions, capabilities.processCode, approvedK2Quantity);
      if (!result.ok) { setError(result.message); return; }
      const edits = result.edits;
      payload = {process_id:Number(report.process_id),note:form.note,reason:changeReason.trim(),machine_lines:edits};
    } else if (approvedMachineNoteOnly) {
      payload = buildApprovedMachineNotePatch({ note: form.note, reason: changeReason, updatedAt: report.updated_at });
      if(approvedGcDuration){
        const edits = buildApprovedGcDurationEdits(machineLines, sourceLines);
        if (!edits) {setError("Thời lượng máy không hợp lệ");return;}
        payload.machine_lines=edits;
      }
      if (isK1Report) payload.extra_data = { press_date: extraData.press_date ?? "", press_box_shift: extraData.press_box_shift ?? "", k1_deduction_work: form.k1DeductionWork ?? "" };
    } else {
    const explicitK2 = capabilities.processCode === "K2" && form.k2WorkbookMode === "K2";
    const currentForm: FormState = (operationMode === "MANUAL" || explicitK2 && usesSingleMachine) && !usesMultiMachineLines ? recalcQuality(form) : form;
    traceEditQuantity("form", { ttOk: form.ttOk, derivedOk: currentForm.ttOk, operationMode, processCode: capabilities.processCode, isCvkMode, lineOk: machineLines.map(line => line.okQuantity) });
    const actualHours = n(form.actualHours) + n(form.actualMinutes) / 60;
    if(isXlbv(capabilities.processCode,report.process_id)){const legacy=!hydrateXlbv(typeof report.extra_data==='string'?JSON.parse(report.extra_data):report.extra_data).xlbvClassification;const error=validateXlbv(form,actualHours,legacy);if(error){setError(error);return;}}
    const deductionHours = parseFlexibleTime(form.deductionTime);
    const totalHours = actualHours + (form.k2ShortageHours !== "" ? Number(form.k2ShortageHours) : (Number.isFinite(deductionHours) ? deductionHours : 0));
    if (totalHours * 60 > MAX_TOTAL_WORK_MINUTES + 0.001) { setError("Tổng thời gian không được vượt quá 12 giờ."); return; }
    const normalizedLines = operationMode === "MACHINE" ? machineLines.filter((line) => line.machineCode.trim() || line.productCode.trim()) : [];
    if (operationMode === "MACHINE" && (!normalizedLines.length || normalizedLines.some((line) => !line.machineCode.trim() || !line.productCode.trim()))) { setError("Vui lòng nhập đủ mã máy và mã sản phẩm cho từng máy."); return; }
    if (operationMode === "MACHINE" && normalizedLines.some(line => line.standardLoading)) { setError("Vui lòng chờ tải định mức."); return; }
    const typedNgOptions: K2NgOption[] = editNgOptions.map((option: { key: NgKey; label?: string }) => ({ key: option.key, label: option.label }));
    const submittedLines = explicitK2 && usesSingleMachine ? normalizedLines.map(line => projectK2SingleMachine(currentForm, line, deductions, selectedDeduction, typedNgOptions)) : normalizedLines;
    if (operationMode === "MACHINE" && normalizedLines.length) {
      const validationError = validateMachineLines({
        processCode: capabilities.processCode,
        canParticipationRequired: ['CAN','EP'].includes(capabilities.processCode),
        machineLines: submittedLines,
        k2ShortageHours: form.k2WorkbookMode === "K2" ? form.k2ShortageHours : undefined,
        activeNgOptions: typedNgOptions,
        maxMachines: maxMachineCount,
        isMachineValid: (code) => editMachineOptions.some((item: any) => s(item.machine_code).trim().toUpperCase() === code.trim().toUpperCase()),
        isProductValid: (machineCode, productCode) => getMachineProductOptions(machineCode).some((item: any) => s(item.product_code).trim().toUpperCase() === productCode.trim().toUpperCase()),
      });
      if (validationError) { setError(validationError); return; }
    }
    payload = buildProductionReportPayload({
      clientRequestId: null, processId: report.process_id, form: { ...currentForm, actualTime: `${form.actualHours}:${form.actualMinutes}`, deductionTime: form.deductionTime, totalTime: `${Math.floor(totalHours)}:${String(Math.round((totalHours % 1) * 60)).padStart(2, "0")}` },
      extraData: capabilities.processCode === "DO" ? { ...extraData, grinding_machine_no: String(normalizedLines[0]?.grindingMachineNo ?? extraData.grinding_machine_no ?? "").trim() } : extraData, operationType, isCutLongProcess: capabilities.isCutLongProcess, processCode: capabilities.processCode, isCvkMode, usesAnyMachine: operationMode === "MACHINE", usesMultiMachineLines, usesSingleMachine,
      previousFirstKqdRows: report.__gc_kqd_first_rows || [],
      machineLines: submittedLines, machineOptions: editMachineOptions, productOptions: editProductOptions, activeNgOptions: editNgOptions, deductions, activeDeductionOptions: editDeductionOptions,
    });
    traceEditQuantity("payload", { ttOk: payload.tt_ok, actualOutput: payload.actual_output, operationMode: payload.operation_mode });
    if (source === "approved" && Array.isArray(payload.machine_lines) && payload.machine_lines.length === 0) delete payload.machine_lines;
    }
    if (!approvedMachineNoteOnly && !approvedMaiDoQuantity) {
      const deductionError = reconcileEditDeductions(report, payload, form.k2WorkbookMode, sourceDeductions);
      if (deductionError) { setError(deductionError); return; }
      payload.updated_at = report.updated_at; payload.expected_updated_at = report.updated_at;
    }
    traceEditQuantity("before-http", { ttOk: payload.tt_ok });
    const approvedEditAudit = { reason: source === "approved" ? changeReason.trim() : undefined };
    Object.assign(payload, approvedEditAudit);
    savingRef.current = true;
    try {
      setSaving(true);
      if (managerRoute) {
        const result = await updateReport(Number(report.id), payload as ProductionReport, source, originalUpdatedAtRef.current);
        originalUpdatedAtRef.current = result?.data?.updated_at || originalUpdatedAtRef.current;
        if (source === "approved" && result?.excel_sync?.status === "failed") {
          showToast("Đã lưu báo cáo trong hệ thống nhưng chưa xếp được yêu cầu đồng bộ Excel. Hãy xuất lại Excel.", "warning");
        }
        const roleBasePath = storedRole === "lead" ? "/lead" : storedRole === "admin" ? "/admin" : storedRole === "admin_ops" ? "/admin-ops" : "/manager";
        navigate(source === "pending" ? `${roleBasePath}/report/${report.id}?source=pending` : `${roleBasePath}/report/${report.id}?source=approved`, { replace: true });
      } else {
        await updateTempReport(Number(report.id), payload);
        navigate(`/worker/history/${report.id}`, { replace: true });
      }
    } catch (e: any) {
      if (["REPORT_VERSION_CONFLICT", "TEMP_REPORT_VERSION_CONFLICT", "TEMP_REPORT_VERSION_REQUIRED"].includes(String(e?.response?.data?.code || "")) || (Number(e?.response?.status) === 409 && !e?.response?.data?.code)) {
        setError("Báo cáo đã được người khác cập nhật. Vui lòng tải lại dữ liệu trước khi lưu. Các thay đổi bạn đang nhập vẫn được giữ trên màn hình.")
        return;
      }
      setError(e?.response?.data?.message || e?.response?.data?.errors?.machine_lines || "Không thể lưu thay đổi.");
    }
    finally { savingRef.current = false; setSaving(false); }
  };

  if (loading) return <div className="detail-container"><div className="detail-state" role="status">Đang tải biểu mẫu...</div></div>;
  if (!report) return <div className="detail-container"><div className="detail-state error">{error || "Không tìm thấy báo cáo."}</div></div>;
  const timeText = managerRoute || !WORKER_EDIT_TIME_LIMIT_ENABLED ? "Không giới hạn" : formatRemaining(remaining);
  const processTitle = readOnly ? `Chi tiết báo cáo · ${report.process_name || capabilities.processCode}` : `Sửa báo cáo · ${report.process_name || capabilities.processCode}`;

  return <div className={`ktc-page worker-form-page ${managerRoute ? "manager-worker-report-form" : ""} ${readOnly ? "manager-worker-report-readonly" : ""}`}>
    <ProcessWorkerHeader processTitle={processTitle} workerName={form.workerName} workerCode={form.workerCode} trainingPercent={form.trainingPercent} workDate={form.workDate} dateOptions={getWorkerAllowedWorkDates()} onBack={() => navigate(-1)} onDateChange={(e) => { if (!readOnly) updateForm("workDate", e.target.value); }} />
    <main className="worker-form-container">
      {error && <div className="worker-form-card" role="alert" style={{ color: "#b42318", marginBottom: 12 }}>{error}</div>}
      {managerRole&&!readOnly&&capabilities.processCode==="GC"&&operationMode==="MACHINE"&&gcGroupId&&<GcGroupEditPanel key={String(report.worker_id)+":"+gcGroupId+":"+source} workerId={Number(report.worker_id)} requestId={gcGroupId} source={source} disabled={saving||groupSaved} onSaved={()=>{setGroupSaved(true);showToast("Đã lưu riêng giờ công nhóm. Tải lại báo cáo trước khi lưu thay đổi khác.","warning");}}/>}
      {groupSaved&&<section role="status">Giờ công nhóm đã lưu. Các thay đổi khác chưa lưu. <button type="button" onClick={()=>window.location.reload()}>Tải lại báo cáo (bỏ bản nháp khác)</button></section>}
      {readOnly && reportSupplement?.(report)}
      {readOnly && <FirstKqdSummary report={report} />}
      {managerRoute && source === "approved" && !readOnly && <section className="worker-form-card" style={{ marginBottom: 12 }}>
        <label htmlFor="approved-change-reason" className="worker-field-label">Lý do chỉnh sửa báo cáo đã duyệt (bắt buộc)</label>
        <textarea id="approved-change-reason" className="worker-text-input" value={changeReason} onChange={(event) => setChangeReason(event.target.value)} maxLength={500} rows={3} required disabled={saving} />
      </section>}
      {!readOnly && approvedMachineNoteOnly && <section className="worker-form-card">
        <label htmlFor="approved-machine-note" className="worker-field-label">Ghi chú</label>
        <textarea id="approved-machine-note" name="note" className="worker-text-input" value={form.note} onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))} maxLength={500} rows={3} disabled={saving} />
        {approvedGcDuration&&machineLines.map((line,index)=><div key={line.id||index}><label>Giờ tham gia thực tế máy {line.machineCode}<input type="number" min="0" max="12" value={line.hours} disabled={saving||groupSaved} onChange={e=>updateLine(index,{hours:e.target.value})}/></label><label>Phút<input type="number" min="0" max="59" value={line.minutes} disabled={saving||groupSaved} onChange={e=>updateLine(index,{minutes:e.target.value})}/></label></div>)}
        <p className="worker-field-hint">{approvedGcDuration?"Chỉnh sửa thời lượng tham gia; khấu trừ vật lý thuộc event.":"Số liệu máy đã duyệt được giữ nguyên;"}  {isK1Report ? "chỉ sửa ghi chú và thông tin riêng Kiểm 1." : "chỉ sửa được ghi chú."}</p>
      </section>}
      {isK1Report && <section className="worker-form-card">
        <h2 className="worker-card-title">Thông tin riêng Kiểm 1</h2>
        <div className="worker-basic-grid">
          <div className="worker-field-block"><label htmlFor="edit-k1-press-date" className="worker-field-label">Ngày tháng Ép</label><input id="edit-k1-press-date" type="date" className="worker-text-input" value={extraData.press_date || ""} onChange={e => setExtraData(current => ({ ...current, press_date: e.target.value }))} disabled={readOnly || saving} /></div>
          <div className="worker-field-block"><label htmlFor="edit-k1-press-box" className="worker-field-label">Ca / thùng Ép</label><input id="edit-k1-press-box" className="worker-text-input" value={extraData.press_box_shift || ""} onChange={e => setExtraData(current => ({ ...current, press_box_shift: e.target.value }))} maxLength={500} disabled={readOnly || saving} /></div>
          {approvedMachineNoteOnly && <div className="worker-field-block"><label htmlFor="edit-k1-deduction-work" className="worker-field-label">Công việc trừ giờ</label><input id="edit-k1-deduction-work" className="worker-text-input" value={form.k1DeductionWork || ""} onChange={e => setForm(current => ({ ...current, k1DeductionWork: e.target.value }))} maxLength={500} disabled={readOnly || saving} /></div>}
        </div>
      </section>}
      {!readOnly && approvedMaiDoQuantity && <section className="worker-form-card" data-testid="approved-mai-do-quantity-editor">
        <h2 className="worker-card-title">Chỉnh sửa sản lượng từng dòng máy</h2>
        <p>Định mức lịch sử, máy, sản phẩm và thời gian được giữ nguyên.</p>
        {machineLines.map((line,index)=><fieldset key={line.id || index} disabled={saving} style={{marginBottom:12}}>
          <legend>{line.machineCode} / {line.productCode}</legend>
          <label className="worker-field-label" htmlFor={`approved-ok-${index}`}>OK</label>
          <input id={`approved-ok-${index}`} className="worker-text-input" inputMode={capabilities.processCode === "CAN" ? "decimal" : "numeric"} value={line.okQuantity} onChange={e=>updateLine(index,{okQuantity:e.target.value})}/>
          {editNgOptions.filter((option:any)=>Number(option.id)>0).map((option:any)=><div key={option.key}>
            <label htmlFor={`approved-ng-${index}-${option.key}`}>{option.label}</label>
            <input id={`approved-ng-${index}-${option.key}`} className="worker-text-input" inputMode={capabilities.processCode === "CAN" ? "decimal" : "numeric"} value={line.defects[option.key] ?? "0"} onChange={e=>updateLine(index,{defects:{...line.defects,[option.key]:e.target.value},selectedDefects:[...new Set([...line.selectedDefects,option.key])]})}/>
          </div>)}
          <p>NG: {approvedLineNg(line)} · KQSX: {Number(line.okQuantity || 0) + approvedLineNg(line)}</p>
        </fieldset>)}
        <label htmlFor="approved-md-note">Ghi chú</label><textarea id="approved-md-note" value={form.note} onChange={e=>setForm(current=>({...current,note:e.target.value}))} disabled={saving} maxLength={500}/>
      </section>}
      <fieldset disabled={readOnly || approvedMachineNoteOnly || approvedMaiDoQuantity} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <ProcessBasicInfoSection processCode={String(report?.process_code || capabilities.processCode)} form={form} setForm={setForm} onFormChange={onFormChange} isCutLongProcess={capabilities.isCutLongProcess} isInspectionProcess={capabilities.isInspectionProcess} isCvkMode={isCvkMode} setIsCvkMode={setIsCvkMode} operationType={operationType} setOperationType={setOperationType} cutExecutionMode={cutExecutionMode} setCutExecutionMode={setCutExecutionMode} operationMode={operationMode} setOperationMode={setOperationMode} usesMultiMachineLines={usesMultiMachineLines} usesSingleMachine={usesSingleMachine} productAutocompleteOptions={toProductAutocompleteOptions(editProductOptions)} getMachineProductAutocompleteOptions={getMachineProductAutocompleteOptions} productOptions={editProductOptions as any} machineAutocompleteOptions={machineAutocompleteOptions} machineOptions={editMachineOptions} loadingMasterData={loadingMasterData} machineCount={machineCount} maxMachineCount={maxMachineCount} machineLines={machineLines} resizeMachineLines={resizeMachineLines} updateMachineLine={updateLine} refreshMachineLineStandard={refreshMachineLineStandard} getMachineNgTotal={getMachineNgTotal} activeNgOptions={editNgOptions as any} activeDeductionOptions={editDeductionOptions as any} toggleMachineDefect={toggleMachineDefect} updateMachineDefectValue={updateMachineDefectValue} />
      {report.process_code === "CVK" && <section className="worker-form-card"><h2 className="worker-card-title">Thông tin công việc</h2><div className="worker-basic-grid"><div className="worker-field-block"><label className="worker-field-label">Loại công việc</label><select className="worker-text-input" value={workType} onChange={(e) => { setWorkType(e.target.value); setForm((current) => ({ ...current, workType: e.target.value })); }}><option>Xuất nhập</option><option>Hỗ trợ</option><option>Kho</option><option>Vệ sinh</option><option>Công việc khác</option></select></div></div></section>}
      {usesMultiMachineLines && <MachineOutputSummary machineLines={machineLines} />}
      {!report.process_code || report.process_code !== "CVK" ? <ProcessQualitySection gcOperationType={capabilities.processCode === "GC" ? operationType : undefined} showFirstKqd={capabilities.processCode === "GC" && operationType === "LONG" && !isCvkMode && !usesMultiMachineLines && isFirstKqdEnabled(form.productName, editProductOptions)} onFirstKqdChange={value => setForm(prev => ({ ...prev, kqdFirst: value }))} form={form} activeNgOptions={editNgOptions as any} selectedNg={selectedNg} showNg={showNg} setShowNg={setShowNg} controlledTtOk qualityLocked={readOnly || usesMultiMachineLines} usesMultiMachineLines={usesMultiMachineLines} operationMode={operationMode} formatIntegerDisplay={formatIntegerDisplay} onTtOkChange={onTtOkChange} onNumberBlur={onNumberBlur} onToggleNg={toggleNg} onNgValue={updateNg} onOtherNgName={(value) => setForm((prev) => ({ ...prev, otherNgName: value }))} /> : null}
      {!usesMultiMachineLines && <ProcessTimeDeductionSection processCode={String(report?.process_code || (Number(report?.process_id) === 4 ? "K1" : ""))} form={form} setForm={setForm} deductions={deductions} activeDeductionOptions={editDeductionOptions as any} selectedDeduction={selectedDeduction} showDeduction={showDeduction} setShowDeduction={setShowDeduction} onToggleDeduction={toggleDeduction} onUpdateDeduction={updateDeduction} onNormalizeDeduction={normalizeDeduction} onWarning={warning} onOtherDeductionName={(value) => setForm((prev) => ({ ...prev, otherDeductionName: value }))} />}
      </fieldset>
      {!readOnly && <div className="worker-action-group"><div className="worker-action-copy"><strong>{saving ? "Đang lưu thay đổi" : "Sẵn sàng lưu báo cáo"}</strong><span>{saving ? "Vui lòng chờ..." : managerRoute ? "Quản lý/Tổ trưởng có thể sửa báo cáo bất cứ lúc nào." : WORKER_EDIT_TIME_LIMIT_ENABLED ? `Còn ${timeText} để sửa báo cáo.` : "Có thể sửa báo cáo không giới hạn thời gian khi còn chờ xử lý."}</span></div><div className="worker-action-buttons"><button type="button" className="worker-reset-button" onClick={() => navigate(-1)} disabled={saving}>Hủy</button><button type="button" className="worker-floating-save" onClick={() => void save()} disabled={groupSaved || saving || (!managerRoute && WORKER_EDIT_TIME_LIMIT_ENABLED && remaining <= 0)}>{saving ? "Đang lưu..." : !managerRoute && WORKER_EDIT_TIME_LIMIT_ENABLED && remaining <= 0 ? "Hết thời gian sửa" : "Lưu thay đổi"}</button></div></div>}
    </main>
  </div>;
}

export default WorkerReportEditV2;
