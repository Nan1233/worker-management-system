import type { Dispatch, SetStateAction } from "react";
import type { ToastContextValue } from "../../components/feedback/toastContext";
import type { DeductionKey, DeductionState, FormState, NgKey } from "./processPageConfig";
import { MAX_TOTAL_WORK_MINUTES, parseIntegerDisplay } from "./processFormUtils";
import { calculateDeductionTimeSummary, getProspectiveTotalWorkMinutes, normalizeDeductionInput, normalizeDeductionStoredValue } from "./processDeductionLogic";
import { applyNgToggleToForm, applyNgValueToForm, applyTtOkToForm, isValidIntegerInput } from "./processQualityLogic";
import { clearZeroNumberField } from "./processInputLogic";

type Input = {
    processCode?: string;
    form: FormState;
    setForm: Dispatch<SetStateAction<FormState>>;
    setDeductions: Dispatch<SetStateAction<DeductionState>>;
    setSelectedDeduction: Dispatch<SetStateAction<DeductionKey[]>>;
    setSelectedNg: Dispatch<SetStateAction<NgKey[]>>;
    activeNgOptions: Parameters<typeof applyNgValueToForm>[3];
    calculateActualOutput: (values: FormState) => number;
    showToast: ToastContextValue["showToast"];
};

// Keep the existing render-scoped handlers and state update ordering.
export function createProcessDetailHandlers({
    processCode, form, setForm, setDeductions, setSelectedDeduction, setSelectedNg,
    activeNgOptions, calculateActualOutput, showToast
}: Input) {
    const updateTotalDeduction = (
        data: DeductionState
    ) => {
        // Các ô chi tiết nhập bằng PHÚT. Ví dụ 70 = 1 giờ 10 phút.
        setForm((prev) => {
            const summary = calculateDeductionTimeSummary(
                data,
                prev.actualHours,
                prev.actualMinutes
            );

            return {
                ...prev,
                actualTime: String(summary.actualTime),
                deductionTime: String(summary.deductionHours),
                totalTime: String(prev.k2WorkbookMode === "K2" && String(prev.k2ShortageHours ?? "").trim() !== "" ? summary.actualTime + Number(prev.k2ShortageHours) : summary.totalTime)
            };
        });
    };


    // =====================================================
    // CẬP NHẬT GIÁ TRỊ MỘT LOẠI TRỪ GIỜ
    // =====================================================

const normalizeDeductionValue = (key: DeductionKey) => {
    setDeductions((prev) => {
        const raw = String(prev[key] || "");
        const normalizedValue = processCode === 'XLBV' && !/^\d*(?:[.,]\d*)?$/.test(raw) ? raw : normalizeDeductionStoredValue(raw);
        const next = { ...prev, [key]: normalizedValue };
        updateTotalDeduction(next);
        return next;
    });
};

const updateDeductionValue = (
    key: DeductionKey,
    value: string
) => {

    const normalizedValue = processCode === 'XLBV' && !/^\d*(?:[.,]\d*)?$/.test(value) ? value : normalizeDeductionInput(value);

    if (normalizedValue !== "" && Number(normalizedValue) > MAX_TOTAL_WORK_MINUTES) {
        showToast("Tổng thời gian tối đa là 12 giờ", "warning");
        return;
    }

    setDeductions((prev) => {
        const next = {
            ...prev,
            [key]: normalizedValue
        };

        const prospectiveTotalMinutes = getProspectiveTotalWorkMinutes(
            next,
            form.actualHours,
            form.actualMinutes
        );

        if (prospectiveTotalMinutes > MAX_TOTAL_WORK_MINUTES) {
            showToast(
                "Không thể tăng thời gian trừ vì tổng thời gian sẽ vượt quá 12 giờ",
                "warning"
            );
            return prev;
        }

        updateTotalDeduction(next);
        return next;
    });

};


    // =====================================================
    // CHỌN / BỎ CHỌN LOẠI TRỪ GIỜ
    // =====================================================

    const handleToggleDeduction = (

        key: DeductionKey,

        checked: boolean

    ) => {

        if (checked) {

            setSelectedDeduction(
                (prev) => {

                    if (
                        prev.includes(
                            key
                        )
                    ) {

                        return prev;

                    }


                    return [
                        ...prev,
                        key
                    ];

                }
            );


            setDeductions((prev) => {

                const next = {

                    ...prev,

                    [key]:
                        prev[key]
                        ||
                        ""

                };


                updateTotalDeduction(
                    next
                );


                return next;

            });


            return;

        }


        setSelectedDeduction(
            (prev) =>
                prev.filter(
                    (item) =>
                        item !== key
                )
        );


        setDeductions((prev) => {

            const next = {

                ...prev,

                [key]:
                    ""

            };


            updateTotalDeduction(
                next
            );


            return next;

        });


        

    };



    // =====================================================
    // CẬP NHẬT GIÁ TRỊ LỖI NG
    // =====================================================

    const handleNgValue = (key: NgKey, value: string) => {
        if (processCode !== 'XLBV' && !isValidIntegerInput(value)) return;
        setForm((prev) =>
            applyNgValueToForm(prev, key, value, activeNgOptions, calculateActualOutput)
        );
    };

    // =====================================================
    // CHỌN / BỎ CHỌN LỖI NG
    // =====================================================

    const handleToggleNg = (key: NgKey, checked: boolean) => {
        setSelectedNg((prev) => {
            if (checked) return prev.includes(key) ? prev : [...prev, key];
            return prev.filter((item) => item !== key);
        });

        setForm((prev) =>
            applyNgToggleToForm(prev, key, checked, activeNgOptions, calculateActualOutput)
        );
    };

    // =====================================================
    // CẬP NHẬT TT OK
    // =====================================================


    const handleTtOkChange = (
        event: React.ChangeEvent<HTMLInputElement>
    ) => {
        const raw = event.target.value;
        // XLBV must not silently turn decimal pieces into a different integer.
        const value = processCode === 'XLBV' ? raw : parseIntegerDisplay(raw);
        if (processCode === 'XLBV') {
            setForm(prev => applyTtOkToForm(prev, value, calculateActualOutput, activeNgOptions));
            return;
        }
        if (!isValidIntegerInput(value)) return;
        setForm((prev) => applyTtOkToForm(prev, value, calculateActualOutput, activeNgOptions));
    };


    // =====================================================
    // BLUR Ô SỐ:
    // NẾU GIÁ TRỊ LÀ 0 THÌ CHUYỂN VỀ RỖNG
    // =====================================================

    const handleNumberBlur = (

        event:
            React.FocusEvent<
                HTMLInputElement
            >

    ) => {

        const {
            name,
            value
        } = event.target;


        if (
            value !==
            "0"
        ) {

            return;

        }


        setForm((prev) => clearZeroNumberField(prev, name, value));

    };


    // =====================================================
    // KIỂM TRA FORM
    // =====================================================


    return { normalizeDeductionValue, updateDeductionValue, handleToggleDeduction, handleNgValue, handleToggleNg, handleTtOkChange, handleNumberBlur };
}
