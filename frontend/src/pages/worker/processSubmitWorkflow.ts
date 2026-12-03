import axios from "axios";
import type { NavigateFunction } from "react-router-dom";
import type { ToastContextValue } from "../../components/feedback/toastContext";
import type { ProductionReport } from "../../types/production";
import type { DuplicatePromptState } from "./processDuplicateReportLogic";
import { createTempReport } from "../../services/productionService";
import { getApiError } from "../../utils/apiError";
import { createClientRequestId } from "../../utils/workerSubmitGuard";
import { classifyProcessSubmitResponse } from "../../utils/processSubmitOutcome";
import { isTransientNetworkFailure } from "../../services/offlineReportQueue";
import { queueRemainingMachineReports } from "./processMachineReportQueue";
import { toDuplicatePrompt } from "./processDuplicateReportLogic";
import { clearProcessDraftAsync } from "./processDraftStorage";

type Ref<T> = { current: T };
type Input = {
    validateForm: () => string;
    setSubmitValidationError: (value: string) => void;
    showToast: ToastContextValue["showToast"];
    focusValidationTarget: (message: string) => void;
    submitLockRef: Ref<boolean>;
    clientRequestIdRef: Ref<string | null>;
    setSubmitting: (value: boolean) => void;
    buildPayloads: (requestId: string | null) => ProductionReport[];
    isRestoringDraftRef: Ref<boolean>;
    resetVersionRef: Ref<number>;
    draftSaveTimerRef: Ref<number | null>;
    process: string;
    navigate: NavigateFunction;
    duplicatePrimaryCompletedRef: Ref<boolean>;
    duplicateForceRequestIdRef: Ref<string | null>;
    pendingSplitPayloadsRef: Ref<ProductionReport[]>;
    setDuplicatePrompt: (value: DuplicatePromptState | null) => void;
    getDuplicateFormSignature: () => string;
};

// Preserve render-scoped state and request IDs; the page owns shared refs.
export function createProcessSubmitWorkflow({
    validateForm, setSubmitValidationError, showToast, focusValidationTarget,
    submitLockRef, clientRequestIdRef, setSubmitting, buildPayloads,
    isRestoringDraftRef, resetVersionRef, draftSaveTimerRef, process, navigate,
    duplicatePrimaryCompletedRef, duplicateForceRequestIdRef, pendingSplitPayloadsRef,
    setDuplicatePrompt, getDuplicateFormSignature
}: Input) {
    const handleSubmit =
        async () => {

            // UX: kiểm tra dữ liệu tại chỗ trước, tránh bắt công nhân chờ một request
            // kiểm tra mạng rồi mới biết form đang thiếu trường bắt buộc.
            const validationMessage = validateForm();

            if (validationMessage) {
                setSubmitValidationError(validationMessage);
                showToast(validationMessage, "warning");
                focusValidationTarget(validationMessage);
                return;
            }


            if (submitLockRef.current) return;
            setSubmitValidationError("");
            submitLockRef.current = true;
            clientRequestIdRef.current ||= createClientRequestId();

            try {
                setSubmitting(true);

                const payloads = buildPayloads(clientRequestIdRef.current);

                if (!navigator.onLine) {
                    queueRemainingMachineReports(payloads);
                    showToast("Đang mất mạng. Các báo cáo đã được lưu trên thiết bị và sẽ tự gửi khi có Internet.", "warning");
                    isRestoringDraftRef.current = true;
                    resetVersionRef.current += 1;
                    if (draftSaveTimerRef.current !== null) {
                        window.clearTimeout(draftSaveTimerRef.current);
                        draftSaveTimerRef.current = null;
                    }
                    void clearProcessDraftAsync(process);
                    clientRequestIdRef.current = null;
                    window.setTimeout(() => navigate("/worker", { replace: true }), 900);
                    return;
                }

                for (let index = 0; index < payloads.length; index += 1) {
                    const payload = payloads[index];
                    let response;
                    try {
                        response = await createTempReport(payload);
                    } catch (error: any) {
                        if (axios.isAxiosError(error) && error.response?.status === 429) {
                            showToast("Bạn thao tác quá nhanh. Dữ liệu trên form vẫn được giữ, vui lòng thử lại sau ít phút.", "warning");
                            return;
                        }
                        if (axios.isAxiosError(error) && error.response?.status === 409 && ["DUPLICATE_PRODUCTION_REPORT", "DUPLICATE_CONFIRMATION_REQUIRED"].includes(String(error.response?.data?.code || ""))) {
                            const duplicateResponse = error.response;
                            const challengeToken = String(duplicateResponse.data?.duplicate_confirmation_token || "").trim();
                            if (challengeToken) {
                                const prompt = toDuplicatePrompt(duplicateResponse.data, payload);
                                if (prompt) {
                                    duplicatePrimaryCompletedRef.current = false;
                                    duplicateForceRequestIdRef.current = null;
                                    pendingSplitPayloadsRef.current = payloads.slice(index + 1);
                                    const reportType = duplicateResponse.data?.report_type === "approved" ? "approved" : "temp";
                                    setDuplicatePrompt({ ...prompt, reportType, formSignature: getDuplicateFormSignature() });
                                    return;
                                }
                            }
                        }
                        if (isTransientNetworkFailure(error)) {
                            queueRemainingMachineReports(payloads.slice(index));
                            showToast("Kết nối Internet bị gián đoạn. Các báo cáo còn lại đã được lưu trên thiết bị và sẽ tự gửi khi có mạng.", "warning");
                            isRestoringDraftRef.current = true;
                    resetVersionRef.current += 1;
                    if (draftSaveTimerRef.current !== null) {
                        window.clearTimeout(draftSaveTimerRef.current);
                        draftSaveTimerRef.current = null;
                    }
                    void clearProcessDraftAsync(process);
                            clientRequestIdRef.current = null;
                            window.setTimeout(() => navigate("/worker", { replace: true }), 900);
                            return;
                        }
                        throw error;
                    }

                    const submitOutcome = classifyProcessSubmitResponse(response);
                    if (submitOutcome === "similar_report" && response?.data?.id) {
                        const prompt = toDuplicatePrompt(response, payload);
                        if (prompt) {
                            duplicatePrimaryCompletedRef.current = false;
                            duplicateForceRequestIdRef.current = null;
                            pendingSplitPayloadsRef.current = payloads.slice(index + 1);
                            setDuplicatePrompt({ ...prompt, formSignature: getDuplicateFormSignature() });
                            return;
                        }
                    }
                }

                pendingSplitPayloadsRef.current = [];
                showToast("Lưu báo cáo thành công. Các báo cáo đã được gửi chờ duyệt.", "success");
                isRestoringDraftRef.current = true;
                    resetVersionRef.current += 1;
                    if (draftSaveTimerRef.current !== null) {
                        window.clearTimeout(draftSaveTimerRef.current);
                        draftSaveTimerRef.current = null;
                    }
                    void clearProcessDraftAsync(process);
                clientRequestIdRef.current = null;
                window.setTimeout(() => navigate("/worker", { replace: true }), 900);

            }
            catch (error: unknown) {

                console.error(
                    "CREATE TEMP REPORT ERROR:",
                    error
                );


                const { message, errors } = getApiError(error, "Lưu báo cáo thất bại");
                const firstFieldError = Object.values(errors)[0];
                showToast(firstFieldError || message, "error");

            }
            finally {

                submitLockRef.current = false;
                setSubmitting(false);

            }

        };
    return handleSubmit;
}
