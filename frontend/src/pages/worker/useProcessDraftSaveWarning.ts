import { useEffect, useRef } from "react";
import { PROCESS_DRAFT_SAVE_FAILED_EVENT } from "./processDraftStorage";
import type { useToast } from "../../components/feedback/toastContext";

export function useProcessDraftSaveWarning(showToast: ReturnType<typeof useToast>["showToast"]) {
    const draftSaveWarningShownRef = useRef(false);
    useEffect(() => {
        const onDraftSaveFailed = () => {
            if (draftSaveWarningShownRef.current) return;
            draftSaveWarningShownRef.current = true;
            showToast("Không thể lưu bản nháp trên thiết bị. Hãy giữ trang này mở và kiểm tra bộ nhớ trước khi rời trang.", "warning");
        };
        window.addEventListener(PROCESS_DRAFT_SAVE_FAILED_EVENT, onDraftSaveFailed);
        return () => window.removeEventListener(PROCESS_DRAFT_SAVE_FAILED_EVENT, onDraftSaveFailed);
    }, [showToast]);
}
