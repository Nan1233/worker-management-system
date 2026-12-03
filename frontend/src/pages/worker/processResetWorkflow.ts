import type { Dispatch, SetStateAction } from "react";
import type { ToastContextValue } from "../../components/feedback/toastContext";
import type { DeductionKey, DeductionState, FormState, MachineLineState, NgKey, OperationMode, OperationType } from "./processPageConfig";
import { initialForm, initialDeduction, getCurrentLocalDate, createEmptyMachineLine } from "./processPageConfig";
import { clearProcessDraftAsync } from "./processDraftStorage";

type Ref<T> = { current: T };
type Setter<T> = Dispatch<SetStateAction<T>>;
type Input = {
    duplicatePrimaryCompletedRef: Ref<boolean>;
    pendingSplitPayloadsRef: Ref<readonly unknown[]>;
    showToast: ToastContextValue["showToast"];
    submitLockRef: Ref<boolean>;
    submitting: boolean;
    form: FormState;
    selectedNg: NgKey[];
    selectedDeduction: DeductionKey[];
    machineLines: MachineLineState[];
    resetVersionRef: Ref<number>;
    isRestoringDraftRef: Ref<boolean>;
    draftSaveTimerRef: Ref<number | null>;
    process: string;
    setForm: Setter<FormState>;
    setSubmitValidationError: Setter<string>;
    clientRequestIdRef: Ref<string | null>;
    duplicateForceRequestIdRef: Ref<string | null>;
    setDeductions: Setter<DeductionState>;
    setSelectedDeduction: Setter<DeductionKey[]>;
    setSelectedNg: Setter<NgKey[]>;
    setOperationType: Setter<OperationType>;
    setOperationMode: Setter<OperationMode>;
    setMachineCount: Setter<number>;
    invalidateMachineLineStandardRequests: () => void;
    setMachineLines: Setter<MachineLineState[]>;
    setShowDeduction: Setter<boolean>;
    setShowNg: Setter<boolean>;
};

export function createProcessResetWorkflow({
    duplicatePrimaryCompletedRef, pendingSplitPayloadsRef, showToast, submitLockRef, submitting, form, selectedNg, selectedDeduction, machineLines, resetVersionRef, isRestoringDraftRef, draftSaveTimerRef, process, setForm, setSubmitValidationError, clientRequestIdRef, duplicateForceRequestIdRef, setDeductions, setSelectedDeduction, setSelectedNg, setOperationType, setOperationMode, setMachineCount, invalidateMachineLineStandardRequests, setMachineLines, setShowDeduction, setShowNg
}: Input) {
    const handleReset = () => {
        if (duplicatePrimaryCompletedRef.current && pendingSplitPayloadsRef.current.length) {
            showToast("Một phần báo cáo đã gửi thành công. Hãy gửi nốt phần còn lại trước khi làm mới biểu mẫu.", "warning");
            return;
        }
        if (submitLockRef.current || submitting) return;
        const hasEnteredData = Boolean(
            form.productName.trim()
            || form.machineNo.trim()
            || Number(form.actualTime || 0) > 0
            || Number(form.ttOk || 0) > 0
            || Number(form.ttNg || 0) > 0
            || selectedNg.length
            || selectedDeduction.length
            || machineLines.some((line) =>
                line.machineCode.trim()
                || line.productCode.trim()
                || Number(line.okQuantity || 0) > 0
                || Number(line.ngQuantity || 0) > 0
                || Number(line.hours || 0) > 0
                || Number(line.minutes || 0) > 0
            )
        );

        if (hasEnteredData && !window.confirm("Làm mới sẽ xóa dữ liệu bạn đang nhập. Bạn có chắc muốn tiếp tục?")) {
            return;
        }

        // Invalidate any pending draft autosave before clearing the form.
        resetVersionRef.current += 1;
        isRestoringDraftRef.current = false;
        if (draftSaveTimerRef.current !== null) {
            window.clearTimeout(draftSaveTimerRef.current);
            draftSaveTimerRef.current = null;
        }
        void clearProcessDraftAsync(process);

        setForm((prev) => ({

            ...initialForm,
            // Explicitly clear every time field so a reset can never retain
            // the previous working/deduction/total time values.
            actualHours: "",
            actualMinutes: "",
            actualTime: "",
            deductionTime: "",
            totalTime: "",

            workDate:
                getCurrentLocalDate(),

            workerCode:
                prev.workerCode,

            workerName:
                prev.workerName,

            trainingPercent:
                prev.trainingPercent

        }));


        setSubmitValidationError("");
        clientRequestIdRef.current = null;
        duplicateForceRequestIdRef.current = null;
        setDeductions(
            initialDeduction
        );


        setSelectedDeduction(
            []
        );


        setSelectedNg(
            []
        );

        setOperationType("CUT");
        setOperationMode("MANUAL");
        setMachineCount(1);
        invalidateMachineLineStandardRequests();
        setMachineLines([createEmptyMachineLine()]);




        setShowDeduction(
            false
        );


        setShowNg(
            false
        );

    };
    return handleReset;
}
