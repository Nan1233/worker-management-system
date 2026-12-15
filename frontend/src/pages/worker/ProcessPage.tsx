import { useProcessDraftSaveWarning } from "./useProcessDraftSaveWarning";
import { cancelProcessDraftAutosave } from "./processDraftLifecycle";
import { validateProcessForm } from "./validateProcessForm";
import { createProcessResetWorkflow } from "./processResetWorkflow";
import { createProcessSubmitWorkflow } from "./processSubmitWorkflow";
import { createProcessDetailHandlers } from "./processDetailHandlers";
import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from "react";

import axios from "axios";

import { clearAuthSession, getStoredUser } from "../../utils/authStorage";

import {
    useLocation,
    useNavigate,
    useParams
} from "react-router-dom";


import {
    createTempReport,
    updateTempReport,
} from "../../services/productionService";

import {
    getCurrentWorker
} from "../../services/workerService";


import type {
    WorkerProfile
} from "../../types/worker";
import {
    resolveProductStandard
} from "../../services/masterDataService";
import type { ProductStandardOption } from "../../services/masterDataService";

import { useToast } from "../../components/feedback/toastContext";
import {
    clearProcessDraftAsync,
} from "./processDraftStorage";
import { createClientRequestId } from "../../utils/workerSubmitGuard";
import { queueRemainingMachineReports, shouldQueuePendingMachineReports } from "./processMachineReportQueue";
import { workerCanAccessProcess } from "../../utils/processAccess";
import { getProcessFormSchema } from "./processFormSchemas";

import type {
    AutocompleteOption
} from "../../components/common/AutocompleteInput";
// =====================================================
// KIỂU DỮ LIỆU FORM
// =====================================================


import {
    clampWorkerWorkDate,
    createEmptyMachineLine,
    getWorkerAllowedWorkDates,
    initialDeduction,
    initialForm,
    processMap,
} from "./processPageConfig";
import { processExtraFields } from "./processExtraFields";
import ProcessExtraFieldsSection from "./components/ProcessExtraFieldsSection";
import ProcessTimeDeductionSection from "./components/ProcessTimeDeductionSection";
import GcWorkerHoursSection from "./components/GcWorkerHoursSection";
import ProcessWorkerHeader from "./components/ProcessWorkerHeader";
import ProcessQualitySection from "./components/ProcessQualitySection";
import { isFirstKqdEnabled } from "./components/firstKqdEligibility";
import ProcessBasicInfoSection from "./components/ProcessBasicInfoSection";
import ProcessSubmitActions from "./components/ProcessSubmitActions";
import {
    filterProductsForProcessScope,
    getInitialOperationMode,
    getProcessCapabilities,
    usesMultiMachineLines as resolveUsesMultiMachineLines,
    usesSingleMachine as resolveUsesSingleMachine,
} from "./processPageDomain";
import {
    calculateActualOutput as calculateActualOutputValue,
    formatIntegerDisplay,
} from "./processFormUtils";
import {
    aggregateMachineLines,
    getMachineNgTotal,
    getMaxMachineCount,
} from "./processMachineLines";
import { focusProcessValidationTarget } from "./processValidationFocus";


import {
    applyProcessFormChange,
} from "./processInputLogic";
import { useDuplicateReportFlow } from "./useDuplicateReportFlow";
import { createDuplicateFormSignature } from "./processDuplicateFormSignature";
import { buildProductionReportPayloads } from "./processReportSubmission";
import { useProcessMasterData } from "./useProcessMasterData";
import { useProcessProductOptions } from "./useProcessProductOptions";
import { useMachineLineStandardLookup } from "./useMachineLineStandardLookup";
import { useProcessDraftAutosave } from "./useProcessDraftAutosave";
import { useProcessDraftRestore } from "./useProcessDraftRestore";
import {
    patchMachineLineItem,
    resizeMachineLineItems,
    toggleMachineLineDefect,
    updateMachineLineDefectValue,
} from "./processMachineLineState";
import { applyMachineAggregateToForm } from "./processMachineFormAggregation";

import type {
    DeductionKey,
    DeductionState,
    FormState,
    MachineLineState,
    NgKey,
    OperationMode,
    OperationType,
} from "./processPageConfig";
// A route/owner change is a new form lifecycle, not a mutation of the old form.
function ProcessPage() {
    const { process = "cat-long" } = useParams();
    const user = getStoredUser();
    return <ProcessPageSession key={JSON.stringify([user?.id, user?.worker_id, user?.worker_code, process])} />;
}

function ProcessPageSession() {

    const { showToast } = useToast();
    const submitLockRef = useRef(false);
    const clientRequestIdRef = useRef<string | null>(null);
    const pendingSplitPayloadsRef = useRef<any[]>([]);
    // A confirmed primary report must not be submitted again when a later split fails.
    const duplicatePrimaryCompletedRef = useRef(false);
    // Reuse the same idempotency key if the server accepted a forced duplicate but its response was lost.
    const duplicateForceRequestIdRef = useRef<string | null>(null);
    const workerInfoRequestSeqRef = useRef(0);
    const masterDataRequestSeqRef = useRef(0);
    const isRestoringDraftRef = useRef(true);
    const draftSaveTimerRef = useRef<number | null>(null);
    const resetVersionRef = useRef(0);
    useProcessDraftSaveWarning(showToast);

    const navigate =
        useNavigate();
    const { key: submitRouteKey } = useLocation();
    const submitRouteGenerationRef = useRef(0);
    useLayoutEffect(() => {
        submitRouteGenerationRef.current += 1;
        return () => { submitRouteGenerationRef.current += 1; };
    }, [submitRouteKey]);


    const {
        process = "cat-long"
    } = useParams();


    const processInfo =
        useMemo(
            () =>

                processMap[process]
                ??
                processMap["cat-long"],

            [process]
        );



    // =================================================
    // HỒ SƠ CÔNG NHÂN
    // =================================================

    const [
        worker,
        setWorker
    ] = useState<WorkerProfile | null>(
        null
    );


    // =================================================
    // DỮ LIỆU FORM
    // =================================================

    const [
        form,
        setForm
    ] = useState<FormState>(
        initialForm
    );

    const processCapabilities = useMemo(() => getProcessCapabilities(process), [process]);
    const {
        processCode,
        isCutLongProcess,
        isInspectionProcess,
        isManualOnlyProcess,
    } = processCapabilities;
    const {
        machineOptions,
        productOptions,
        activeNgOptions,
        activeDeductionOptions,
        loadingMasterData,
     } = useProcessMasterData(processInfo.id, processCode, Boolean(
        worker && workerCanAccessProcess(worker, getProcessFormSchema(process).processId, processCode)
        && String(worker.worker_code) === String(getStoredUser()?.worker_code ?? "")
    ));


    useEffect(() => {
        masterDataRequestSeqRef.current += 1;
    }, [processInfo.id, processCode, showToast]);


const machineAutocompleteOptions =
    useMemo<AutocompleteOption[]>(
        () =>

            machineOptions.map(
                (
                    machine: (typeof machineOptions)[number]
                ) => ({

                    value:
                        machine.machine_code,

                    label:
                        machine.machine_code,

                    workType:
                        machine.gc_work_type,

                    maxWorkersPerMachine:
                        machine.max_workers_per_machine

                })
            ),

        [machineOptions]
    );
    const [operationType, setOperationType] = useState<OperationType>("CUT");
    const [isCvkMode, setIsCvkMode] = useState(false);
    const [cutExecutionMode, setCutExecutionMode] = useState<"AUTO" | "NON_AUTO">("AUTO");
    const [operationMode, setOperationMode] = useState<OperationMode>(
        () => getInitialOperationMode(processCapabilities)
    );

    const scopedProductOptions = useMemo<ProductStandardOption[]>(
        () => filterProductsForProcessScope({
            products: productOptions,
            processCode,
            processId: processInfo.id,
            operationType,
        }),
        [productOptions, processCode, processInfo.id, operationType]
    );

    const [machineCount, setMachineCount] = useState(1);
    const [machineLines, setMachineLines] = useState<MachineLineState[]>(() => [createEmptyMachineLine()]);
    const [extraData, setExtraData] = useState<Record<string, string>>({});

    const updateMachineLine = useCallback((index: number, patch: Partial<MachineLineState>) => {
        setMachineLines((current) => patchMachineLineItem(current, index, patch));
    }, []);

    const { refreshMachineLineStandard, invalidateMachineLineStandardRequests } = useMachineLineStandardLookup({
        processCode,
        processId: processInfo.id,
        workDate: form.workDate,
        updateMachineLine,
    });

    const currentExtraFields = processExtraFields[process] || [];
    const usesMultiMachineLines = resolveUsesMultiMachineLines(processCapabilities, operationMode);
    const usesSingleMachine = resolveUsesSingleMachine(processCapabilities, operationMode);
    const usesAnyMachine = usesMultiMachineLines || usesSingleMachine;
    const usesMachineLineAccounting = usesMultiMachineLines;

    const {
        productAutocompleteOptions,
        getMachineProductOptions,
        getMachineProductAutocompleteOptions,
    } = useProcessProductOptions({
        processCode,
        products: scopedProductOptions,
        machineOptions,
        selectedMachine: form.machineNo,
        usesAnyMachine,
        usesSingleMachine,
    });
    useEffect(() => {
        if (isRestoringDraftRef.current) return;
        if (!isCutLongProcess) return;
        setForm((current) => current.productName ? { ...current, productName: "", standardOutput: "" } : current);
        invalidateMachineLineStandardRequests();
        setMachineLines((current) => current.some((line) => Boolean(line.productCode))
            ? current.map((line) => line.productCode
                ? { ...line, productCode: "", standardOutputPerHour: 0, standardTimeSeconds: null, standardSource: null, standardLoading: false, standardError: "" }
                : line)
            : current);
    }, [operationType, isCutLongProcess, invalidateMachineLineStandardRequests]);

    useEffect(() => {
        if (isRestoringDraftRef.current) return;
        if (!isCutLongProcess && !isInspectionProcess) return;
        setForm((current) => ({ ...current, productName: "", standardOutput: "", machineNo: "" }));
        invalidateMachineLineStandardRequests();
        setMachineLines([createEmptyMachineLine()]);
        setMachineCount(1);
    }, [operationMode, isCutLongProcess, isInspectionProcess, invalidateMachineLineStandardRequests]);

    useEffect(() => {
        if (isRestoringDraftRef.current) return;
        setExtraData({});
        invalidateMachineLineStandardRequests();
        setMachineLines([createEmptyMachineLine()]);
        setMachineCount(1);
        setOperationMode(
            ["MAI", "DO", "EP", "CAN"].includes(processCode) ? "MACHINE" : "MANUAL"
        );
    }, [process, processCode, invalidateMachineLineStandardRequests]);

    useEffect(() => {
        if (!usesSingleMachine) {
            setForm((current) => current.machineNo ? { ...current, machineNo: "" } : current);
        }
    }, [usesSingleMachine]);

    // Machine-count limits are enforced by the shared domain helper.
    const maxMachineCount = useMemo(() => getMaxMachineCount(processCode, machineLines, machineOptions), [processCode, machineLines, machineOptions]);

    useEffect(() => {
        if (machineCount > maxMachineCount) {
            setMachineCount(maxMachineCount);
            invalidateMachineLineStandardRequests(maxMachineCount);
            setMachineLines((current) => current.slice(0, maxMachineCount));
        }
    }, [machineCount, maxMachineCount, invalidateMachineLineStandardRequests]);

    const resizeMachineLines = (count: number) => {
        const normalizedCount = Math.min(maxMachineCount, Math.max(1, count));
        if (normalizedCount < machineCount) invalidateMachineLineStandardRequests(normalizedCount);
        setMachineCount(normalizedCount);
        setMachineLines((current) => resizeMachineLineItems(current, count, maxMachineCount));
    };


    const toggleMachineDefect = (lineIndex: number, key: string) => {
        setMachineLines((current) => toggleMachineLineDefect(current, lineIndex, key, processCode));
    };

    const updateMachineDefectValue = (lineIndex: number, key: string, value: string) => {
        setMachineLines((current) => updateMachineLineDefectValue(current, lineIndex, key, value, processCode));
    };

    useEffect(() => {
        if (!usesMultiMachineLines) return;

        const aggregate = aggregateMachineLines(machineLines, activeNgOptions, processCode);

        setSelectedNg(aggregate.selectedNg);
        setForm((current) => applyMachineAggregateToForm(current, aggregate, machineLines.length, activeNgOptions));
    }, [usesMultiMachineLines, machineLines, activeNgOptions, processCode]);

    useEffect(() => {
        let active = true;
        if (!form.productName.trim() || !form.workDate) {
            return () => { active = false; };
        }
        void resolveProductStandard(
            processInfo.id,
            form.machineNo.trim(),
            form.productName.trim(),
            form.workDate
        ).then((resolved) => {
            if (!active) return;
            const resolvedOutput = Number(resolved.resolved_output_per_hour || 0);
            if (resolvedOutput > 0) {
                setForm((current) => ({ ...current, standardOutput: String(resolvedOutput) }));
            }
        }).catch(() => {
            // Standard lookup failure keeps the manually entered standard; KQD is always ordinary NG.
        });
        return () => { active = false; };
    }, [processInfo.id, form.machineNo, form.productName, form.workDate]);

    // KQD is an ordinary NG defect: actual output is always TT OK + every NG.
    useEffect(() => {
        // Draft restore flips a ref asynchronously; that does not schedule this
        // effect again. Initialize K2 even during restore, then preserve any
        // explicit restored F (including zero) when the draft arrives.
        if (processCode === "K2") {
            setForm(current => {
                const shortage = String(current.k2ShortageHours ?? "").trim();
                if (current.k2WorkbookMode === "K2" && shortage !== "") return current;
                const f = shortage === "" ? "0" : shortage;
                return { ...current, k2WorkbookMode: "K2", k2ShortageHours: f,
                    totalTime: String(current.actualTime ?? "").trim() === "" ? current.totalTime : String((Number(current.actualTime) || 0) + Number(f)) };
            });
        } else if (!isRestoringDraftRef.current) {
            setForm(current => current.k2WorkbookMode ? { ...current, k2WorkbookMode: "", k2ShortageHours: "" } : current);
        }
    }, [processCode, form.k2ShortageHours, form.k2WorkbookMode]);

    const calculateActualOutput = (values: FormState): number =>
        calculateActualOutputValue(values, activeNgOptions);

// CHI TIẾT TRỪ GIỜ
    // =================================================

    const [
        deductions,
        setDeductions
    ] = useState<DeductionState>(
        initialDeduction
    );


    // =================================================
    // DANH SÁCH LOẠI TRỪ GIỜ ĐÃ CHỌN
    // =================================================

    const [
        selectedDeduction,
        setSelectedDeduction
    ] = useState<DeductionKey[]>([]);


    // =================================================
    // DANH SÁCH LỖI NG ĐÃ CHỌN
    // =================================================

    const [
        selectedNg,
        setSelectedNg
    ] = useState<NgKey[]>([]);


    // =================================================
    // MỞ / ĐÓNG DANH SÁCH TRỪ GIỜ
    // =================================================

    const [
        showDeduction,
        setShowDeduction
    ] = useState(false);


    // =================================================
    // MỞ / ĐÓNG DANH SÁCH LỖI NG
    // =================================================

    const [
        showNg,
        setShowNg
    ] = useState(false);


    // =================================================
    // LÝ DO DỪNG MÁY
    // =================================================

    // =================================================
    // TRẠNG THÁI TẢI WORKER
    // =================================================

    const [
        loadingWorker,
        setLoadingWorker
    ] = useState(true);


    // =================================================
    // TRẠNG THÁI GỬI FORM
    // =================================================

    const [
        submitting,
        setSubmitting
    ] = useState(false);
    const [submitValidationError, setSubmitValidationError] = useState("");

    const {
        duplicatePrompt,
        setDuplicatePrompt,
    } = useDuplicateReportFlow();

    // The duplicate prompt is bound to the entire form snapshot that produced its payload.
    // Include machine lines, deductions and operation modes too; checking only parent totals
    // could allow a stale duplicate payload after a machine-line edit.
    const getDuplicateFormSignature = useCallback(() => createDuplicateFormSignature({
        processId: processInfo.id,
        process,
        form,
        extraData,
        operationType,
        isCvkMode,
        cutExecutionMode,
        operationMode,
        machineLines,
        machineCount,
        deductions,
        selectedDeduction,
        selectedNg,
    }), [
        processInfo.id,
        process,
        form,
        extraData,
        operationType,
        isCvkMode,
        cutExecutionMode,
        operationMode,
        machineLines,
        machineCount,
        deductions,
        selectedDeduction,
        selectedNg,
    ]);

    const finishDuplicateAction = useCallback(async () => {
        // A confirmed duplicate creation/update is a successful submission.
        // Cancel any pending autosave and invalidate its snapshot before
        // clearing, otherwise navigating back can restore an already-sent form.
        resetVersionRef.current += 1;
        cancelProcessDraftAutosave(draftSaveTimerRef);
        isRestoringDraftRef.current = true;
        try {
            await clearProcessDraftAsync(process);
        } catch {
            // Submission already succeeded; do not retry it on cleanup failure.
            showToast("Báo cáo đã lưu nhưng chưa xóa được bản nháp trên thiết bị.", "warning");
        }
        setDuplicatePrompt(null);
        pendingSplitPayloadsRef.current = [];
        duplicatePrimaryCompletedRef.current = false;
        duplicateForceRequestIdRef.current = null;
        clientRequestIdRef.current = null;
        submitLockRef.current = false;
        setSubmitting(false);
        navigate("/worker", { replace: true });
    }, [navigate, process, setDuplicatePrompt, showToast]);

    const handleCreateDuplicateAnyway = async () => {
        if (submitLockRef.current || !duplicatePrompt) return;
        submitLockRef.current = true;
        const snapshotMatches = duplicatePrompt.formSignature === getDuplicateFormSignature();
        if (!snapshotMatches) {
            submitLockRef.current = false;
            showToast("Dữ liệu trên form đã thay đổi sau khi phát hiện báo cáo trùng. Vui lòng lưu lại để kiểm tra lại.", "warning");
            if (!duplicatePrimaryCompletedRef.current) {
                duplicateForceRequestIdRef.current = null;
                setDuplicatePrompt(null);
            }
            return;
        }
        try {
            setSubmitting(true);
            if (!duplicatePrimaryCompletedRef.current) {
                duplicateForceRequestIdRef.current ||= createClientRequestId();
                await createTempReport({
                    ...duplicatePrompt.payload,
                    client_request_id: duplicateForceRequestIdRef.current,
                    force_create: true,
                    duplicate_confirmation_token: duplicatePrompt.confirmationToken,
                });
                duplicatePrimaryCompletedRef.current = true;
            }
            const pendingCount = pendingSplitPayloadsRef.current.length;
            // Persist every remaining machine report BEFORE navigating away.
            // A browser reload must not discard the rest of this split submit.
            if (pendingCount) queueRemainingMachineReports(pendingSplitPayloadsRef.current);
            showToast(pendingCount ? "Đã xác nhận báo cáo trùng. Các báo cáo máy còn lại đã lưu an toàn và đang đồng bộ." : "Đã tạo báo cáo trùng theo xác nhận.", pendingCount ? "warning" : "success");
            await finishDuplicateAction();
        } catch (error: unknown) {
            // After the primary report succeeded, preserve the unsent split reports
            // across a page reload when connectivity becomes unreliable. Their
            // original client_request_id values make offline retries idempotent.
            if (shouldQueuePendingMachineReports(duplicatePrimaryCompletedRef.current, error)) {
                try {
                    queueRemainingMachineReports(pendingSplitPayloadsRef.current);
                    showToast("Báo cáo chính đã lưu. Các báo cáo còn lại đã được đưa vào hàng đợi và sẽ tự đồng bộ khi có mạng.", "warning");
                    await finishDuplicateAction();
                    return;
                } catch (queueError: unknown) {
                    showToast(queueError instanceof Error ? queueError.message : "Không thể lưu báo cáo còn lại trên thiết bị.", "error");
                }
            }
            showToast((error as any)?.response?.data?.message || (duplicatePrimaryCompletedRef.current ? "Báo cáo chính đã được xử lý. Một báo cáo còn lại chưa gửi được; hãy thử lại để tiếp tục phần chưa gửi." : "Không thể tạo báo cáo."), "error");
            submitLockRef.current = false;
            setSubmitting(false);
        }
    };

    const handleUpdateExistingReport = async () => {
        if (submitLockRef.current || !duplicatePrompt || duplicatePrompt.reportType === "approved") return;
        submitLockRef.current = true;
        const snapshotMatches = duplicatePrompt.formSignature === getDuplicateFormSignature();
        if (!snapshotMatches) {
            submitLockRef.current = false;
            showToast("Dữ liệu trên form đã thay đổi sau khi phát hiện báo cáo trùng. Vui lòng kiểm tra lại.", "warning");
            if (!duplicatePrimaryCompletedRef.current) setDuplicatePrompt(null);
            return;
        }
        try {
            setSubmitting(true);
            if (!duplicatePrimaryCompletedRef.current) {
                await updateTempReport(duplicatePrompt.reportId, { ...duplicatePrompt.payload, id: duplicatePrompt.reportId });
                duplicatePrimaryCompletedRef.current = true;
            }
            const pendingCount = pendingSplitPayloadsRef.current.length;
            // Save the complete remainder atomically before clearing the form.
            if (pendingCount) queueRemainingMachineReports(pendingSplitPayloadsRef.current);
            showToast(pendingCount ? "Đã cập nhật báo cáo chính. Các báo cáo máy còn lại đã lưu an toàn và đang đồng bộ." : "Đã cập nhật báo cáo hiện có.", pendingCount ? "warning" : "success");
            await finishDuplicateAction();
        } catch (error: unknown) {
            if (shouldQueuePendingMachineReports(duplicatePrimaryCompletedRef.current, error)) {
                try {
                    queueRemainingMachineReports(pendingSplitPayloadsRef.current);
                    showToast("Báo cáo chính đã cập nhật. Các báo cáo còn lại đã lưu vào hàng đợi offline.", "warning");
                    await finishDuplicateAction();
                    return;
                } catch (queueError: unknown) {
                    showToast(queueError instanceof Error ? queueError.message : "Không thể lưu báo cáo còn lại trên thiết bị.", "error");
                }
            }
            showToast((error as any)?.response?.data?.message || (duplicatePrimaryCompletedRef.current ? "Báo cáo chính đã được cập nhật. Một báo cáo còn lại chưa gửi được; hãy thử lại để tiếp tục phần chưa gửi." : "Không thể cập nhật báo cáo."), "error");
            submitLockRef.current = false;
            setSubmitting(false);
        }
    };

    // Separate-run duplicate creation deliberately gets a fresh id and server challenge.
    // Contract: separate-run payload gets a fresh client_request_id and server confirmation token.
    // Contract: reportType: duplicateResponse.data?.report_type === "approved" is the approved-state discriminator.


    useProcessDraftRestore({
        process,
        ownerReady: Boolean(worker && form.workerCode && String(worker.worker_code) === form.workerCode),
        isRestoringDraftRef,
        setForm,
        setDeductions,
        setSelectedDeduction,
        setSelectedNg,
        setMachineLines,
        setMachineCount,
        setOperationType,
        setIsCvkMode,
        setCutExecutionMode,
        setOperationMode,
        setExtraData,
    });

    useProcessDraftAutosave({
        process,
        processCode,
        form,
        deductions,
        selectedDeduction,
        selectedNg,
        machineLines,
        machineCount,
        operationType,
        operationMode,
        isCvkMode,
        cutExecutionMode,
        extraData,
        loadingWorker,
        loadingMasterData,
        submitting,
        isRestoringDraftRef,
        draftSaveTimerRef,
        resetVersionRef,
    });

    const [isOnline, setIsOnline] = useState(() => navigator.onLine);

    useEffect(() => {
        const online = () => setIsOnline(true);
        const offline = () => setIsOnline(false);
        window.addEventListener("online", online);
        window.addEventListener("offline", offline);
        return () => {
            window.removeEventListener("online", online);
            window.removeEventListener("offline", offline);
        };
    }, []);

    // =====================================================
    // LẤY THÔNG TIN WORKER THEO USER ID
    // =====================================================

    useEffect(() => {
        const requestSeq = ++workerInfoRequestSeqRef.current;
        const isCurrentRequest = () => workerInfoRequestSeqRef.current === requestSeq;

        const loadWorkerInfo =
            async () => {

                try {

                    setLoadingWorker(
                        true
                    );


                    const savedUser = getStoredUser();

                    if (!savedUser) {
                        clearAuthSession({ bumpEpoch: false });
                        navigate("/login", { replace: true });
                        return;
                    }


                    const workerData =
                        await getCurrentWorker();

                    if (!isCurrentRequest()) return;
                    const schema = getProcessFormSchema(process);
                    if (!workerCanAccessProcess(workerData, schema.processId, schema.processCode)) {
                        showToast("Bạn chưa được phân công công đoạn này.", "error");
                        navigate("/worker/process/select", { replace: true });
                        return;
                    }

                    if (!isCurrentRequest()) return;

                    setWorker(
                        workerData
                    );


                    setForm(
                        (prev) => ({

                            ...prev,

                            workerCode:
                                workerData.worker_code
                                ||
                                "",

                            workerName:
                                workerData.full_name
                                ||
                                "",

                            trainingPercent:
    workerData.training_percent !== null
    &&
    workerData.training_percent !== undefined

        ? String(
            workerData.training_percent
        )

        : ""

                        })
                    );

                }
                catch (error: unknown) {
                    if (!isCurrentRequest()) return;

                    console.error(
                        "LOAD WORKER ERROR:",
                        error
                    );


                    if (
                        axios.isAxiosError(
                            error
                        )
                        &&
                        error.response?.status
                        ===
                        401
                    ) {

                        clearAuthSession({ bumpEpoch: false });


                        navigate(
                            "/login",
                            {
                                replace: true
                            }
                        );


                        return;

                    }


                    const message =

                        axios.isAxiosError(
                            error
                        )

                            ? error.response
                                ?.data
                                ?.message

                                ||

                                "Không lấy được thông tin nhân viên"

                            : error instanceof Error

                                ? error.message

                                : "Không lấy được thông tin nhân viên";


                    showToast(
                        message
                    );

                }
                finally {
                    if (isCurrentRequest()) {
                        setLoadingWorker(false);
                    }
                }

            };


        void loadWorkerInfo();
        return () => { workerInfoRequestSeqRef.current += 1; };
    }, [navigate, process, showToast]);
        // =====================================================
    // INPUT THÔNG THƯỜNG
    // =====================================================

    const handleChange = (
        event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
    ) => {
        const { name, value } = event.target;
        setForm((prev) => applyProcessFormChange(prev, name, value, calculateActualOutput));
    };

    // =====================================================
    // CHỈ CHO PHÉP NHẬP SỐ THẬP PHÂN
    // =====================================================

// =====================================================
// KIỂM TRA SỐ THẬP PHÂN
// Cho phép:
// ""
// 1
// 1.5
// 0.25
// =====================================================






    // =====================================================
    // INPUT SỐ THỜI GIAN
    // =====================================================




    // =====================================================
    // INPUT SẢN LƯỢNG / ĐỊNH MỨC
    // =====================================================

   
    // =====================================================
    // TÍNH TỔNG THỜI GIAN TRỪ
    // =====================================================

    const {
        normalizeDeductionValue, updateDeductionValue, handleToggleDeduction,
        handleNgValue, handleToggleNg, handleTtOkChange, handleNumberBlur
    } = createProcessDetailHandlers({
        processCode, form, setForm, setDeductions, setSelectedDeduction, setSelectedNg,
        activeNgOptions, calculateActualOutput, showToast
    });

    const validateForm = (): string => validateProcessForm({
        loadingMasterData,
        loadingWorker,
        worker,
        form,
        deductions,
        activeNgOptions,
        selectedNg,
        selectedDeduction,
        usesMachineLineAccounting,
        isCvkMode,
        machineLines,
        usesMultiMachineLines,
        usesSingleMachine,
        getMachineProductOptions,
        scopedProductOptions,
        machineOptions,
        processCode,
        maxMachineCount,
        isManualOnlyProcess,
        calculateActualOutput,
        currentExtraFields,
        extraData,
    });


    // =====================================================
    // GỬI BÁO CÁO
    // =====================================================

    const focusValidationTarget = (message: string) =>
        focusProcessValidationTarget(message, usesMultiMachineLines, setShowNg, setShowDeduction);

    const handleSubmit = () => {
        const generation = submitRouteGenerationRef.current;
        const origin = window.location.href;
        return createProcessSubmitWorkflow({
        isSubmitRouteCurrent: () => submitRouteGenerationRef.current === generation && window.location.href === origin,
        validateForm, setSubmitValidationError, showToast, focusValidationTarget,
        submitLockRef, clientRequestIdRef, setSubmitting,
        buildPayloads: (clientRequestId) => buildProductionReportPayloads({
                    clientRequestId,
                    processId: processInfo.id,
                    form,
                    extraData,
                    operationType,
                    isCutLongProcess,
                    isCvkMode,
                    processCode,
                    usesAnyMachine,
                    usesMultiMachineLines,
                    usesSingleMachine,
                    machineLines,
                    machineOptions,
                    productOptions: scopedProductOptions,
                    activeNgOptions,
                    deductions,
                    activeDeductionOptions,
                
        }),
        isRestoringDraftRef, resetVersionRef, draftSaveTimerRef, process, navigate,
        duplicatePrimaryCompletedRef, duplicateForceRequestIdRef, pendingSplitPayloadsRef,
        setDuplicatePrompt, getDuplicateFormSignature
        })();
    };

    // =====================================================
    // LÀM MỚI FORM
    // =====================================================

    const handleReset = () => createProcessResetWorkflow({
        duplicatePrimaryCompletedRef, pendingSplitPayloadsRef, showToast, submitLockRef, submitting, form, selectedNg, selectedDeduction, machineLines, resetVersionRef, isRestoringDraftRef, draftSaveTimerRef, process, setForm, setSubmitValidationError, clientRequestIdRef, duplicateForceRequestIdRef, setDeductions, setSelectedDeduction, setSelectedNg, setOperationType, setOperationMode, setMachineCount, invalidateMachineLineStandardRequests, setMachineLines, setShowDeduction, setShowNg
    })();
        return (

        <main className="worker-form-page">

            <div className="worker-form-shell">

                {!isOnline ? (
                    <div className="worker-offline-banner" role="status">
                        Đang ngoại tuyến · Bạn vẫn có thể nhập báo cáo. Dữ liệu sẽ lưu trên thiết bị và tự đồng bộ khi có Internet.
                    </div>
                ) : null}

                <ProcessWorkerHeader
                    processTitle={processInfo.title}
                    workerName={form.workerName}
                    workerCode={form.workerCode}
                    trainingPercent={form.trainingPercent}
                    workDate={clampWorkerWorkDate(form.workDate)}
                    dateOptions={getWorkerAllowedWorkDates()}
                    onBack={() => navigate(-1)}
                    onDateChange={handleChange}
                />

                <ProcessBasicInfoSection
                    processCode={processCode}
                    form={form}
                    setForm={setForm}
                    onFormChange={handleChange}
                    isCutLongProcess={isCutLongProcess}
                    isInspectionProcess={isInspectionProcess}
                    isCvkMode={isCvkMode}
                    setIsCvkMode={setIsCvkMode}
                    operationType={operationType}
                    setOperationType={setOperationType}
                    operationMode={operationMode}
                    setOperationMode={setOperationMode}
                    cutExecutionMode={cutExecutionMode}
                    setCutExecutionMode={setCutExecutionMode}
                    usesMultiMachineLines={usesMultiMachineLines}
                    usesSingleMachine={usesSingleMachine}
                    productAutocompleteOptions={productAutocompleteOptions}
                    getMachineProductAutocompleteOptions={getMachineProductAutocompleteOptions}
                    productOptions={scopedProductOptions}
                    machineAutocompleteOptions={machineAutocompleteOptions}
                    machineOptions={machineOptions}
                    loadingMasterData={loadingMasterData}
                    machineCount={machineCount}
                    maxMachineCount={maxMachineCount}
                    machineLines={machineLines}
                    resizeMachineLines={resizeMachineLines}
                    updateMachineLine={updateMachineLine}
                    refreshMachineLineStandard={refreshMachineLineStandard}
                    getMachineNgTotal={getMachineNgTotal}
                    activeNgOptions={activeNgOptions}
                    activeDeductionOptions={activeDeductionOptions}
                    toggleMachineDefect={toggleMachineDefect}
                    updateMachineDefectValue={updateMachineDefectValue}
                />

                {processCode !== "CAN" && processCode !== "DO" && <ProcessExtraFieldsSection
                    fields={currentExtraFields}
                    extraData={extraData}
                    setExtraData={setExtraData}
                />}

                {processCode === "GC" && usesMachineLineAccounting && !isCvkMode && <GcWorkerHoursSection form={form} setForm={setForm} />}
                {!usesMachineLineAccounting && (
                    <ProcessTimeDeductionSection
                        processCode={processCode}
                        form={form}
                        setForm={setForm}
                        deductions={deductions}
                        activeDeductionOptions={activeDeductionOptions}
                        selectedDeduction={selectedDeduction}
                        showDeduction={showDeduction}
                        setShowDeduction={setShowDeduction}
                        onToggleDeduction={handleToggleDeduction}
                        onUpdateDeduction={updateDeductionValue}
                        onNormalizeDeduction={normalizeDeductionValue}
                        onOtherDeductionName={(value) => setForm((current) => ({ ...current, otherDeductionName: value }))}
                        onWarning={(message) => showToast(message, "warning")}
                    />
                )}

                                {/* =================================================
                    SẢN XUẤT
                ================================================= */}

                


                {!isCvkMode && (
                <ProcessQualitySection
                    controlledTtOk={processCode === 'XLBV'}
                    gcOperationType={processCode === "GC" ? operationType : undefined}
                    showFirstKqd={processCode === "GC" && operationType === "LONG" && !isCvkMode && !usesMultiMachineLines && isFirstKqdEnabled(form.productName, scopedProductOptions)}
                    onFirstKqdChange={value => setForm(prev => ({ ...prev, kqdFirst: value }))}
                    form={form}
                    activeNgOptions={activeNgOptions}
                    selectedNg={selectedNg}
                    showNg={showNg}
                    setShowNg={setShowNg}
                    usesMultiMachineLines={usesMultiMachineLines}
                    operationMode={operationMode}
                    formatIntegerDisplay={formatIntegerDisplay}
                    onTtOkChange={handleTtOkChange}
                    onNumberBlur={handleNumberBlur}
                    onToggleNg={handleToggleNg}
                    onNgValue={handleNgValue}
                    onOtherNgName={(value) => setForm((current) => ({ ...current, otherNgName: value }))}
                />
                )}

                {processCode === "EP" && (
                    <section className="worker-form-card">
                        <label htmlFor="ep-production-note" className="worker-card-title">
                            Ghi chú (không bắt buộc)
                        </label>
                        <textarea
                            id="ep-production-note"
                            value={form.note}
                            onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))}
                            placeholder="Nhập ghi chú về quá trình sản xuất hoặc sự cố máy (nếu có)"
                            rows={3}
                            maxLength={2000}
                            style={{ width: "100%", boxSizing: "border-box", padding: "12px", borderRadius: "10px", border: "1px solid #cbd5e1", font: "inherit", resize: "vertical" }}
                        />
                    </section>
                )}

                {submitValidationError && <div className="worker-submit-validation-error" role="alert">
                    <strong>Chưa thể nộp báo cáo</strong>
                    <span>{submitValidationError}</span>
                    <button type="button" onClick={() => setSubmitValidationError("")} aria-label="Đóng thông báo kiểm tra">×</button>
                </div>}
                <ProcessSubmitActions
                duplicatePrompt={duplicatePrompt}
                submitting={submitting}
                loadingWorker={loadingWorker}
                loadingMasterData={loadingMasterData}
                onCancelDuplicate={() => {
                    if (duplicatePrimaryCompletedRef.current && pendingSplitPayloadsRef.current.length) {
                        showToast("Một phần báo cáo đã gửi thành công. Vui lòng thử lại để gửi nốt các báo cáo còn lại trước khi thoát.", "warning");
                        return;
                    }
                    setDuplicatePrompt(null);
                    pendingSplitPayloadsRef.current = [];
                    duplicatePrimaryCompletedRef.current = false;
                    duplicateForceRequestIdRef.current = null;
                    submitLockRef.current = false;
                }}
                onUpdateExisting={() => void handleUpdateExistingReport()}
                onCreateDuplicate={() => void handleCreateDuplicateAnyway()}
                canUpdateExisting={duplicatePrompt?.reportType !== "approved"}
                    onReset={handleReset}
                    onSubmit={() => void handleSubmit()}
                />

            </div>

        </main>

    );

}


export default ProcessPage;