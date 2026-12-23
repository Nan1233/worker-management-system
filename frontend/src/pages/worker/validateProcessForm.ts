import { gcWorkerHours } from "./gcWorkerHours";
import type { MachineOption, ProductStandardOption } from "../../services/masterDataService";
import type { FormState, DeductionState, MachineLineState } from "./processPageConfig";
import type { ExtraFieldDefinition } from "./processExtraFields";
import { getWorkerMinWorkDate, getWorkerMaxWorkDate } from "./processPageConfig";
import { validateWorkerWorkDate } from "./processWorkDateLogic";
import { validateMachineLines, validateSharedReportNumbers } from "./processPageValidation";
import { parseFlexibleTime, MAX_TOTAL_WORK_MINUTES } from "./processFormUtils";
import { calculateNgTotal } from "./processQualityLogic";
import { filterProductsForSelection, getFullProductCode } from "./productSuggestionRules";

type ValidationInput = {
    loadingMasterData: boolean;
    loadingWorker: boolean;
    worker: unknown;
    form: FormState;
    deductions: DeductionState;
    activeNgOptions: Array<{key:string;code?:string|null}>;
    selectedNg: string[];
    selectedDeduction: string[];
    usesMachineLineAccounting: boolean;
    isCvkMode: boolean;
    machineLines: MachineLineState[];
    usesMultiMachineLines: boolean;
    usesSingleMachine: boolean;
    getMachineProductOptions: (machineCode:string)=>ProductStandardOption[];
    scopedProductOptions: ProductStandardOption[];
    machineOptions: MachineOption[];
    processCode: string;
    maxMachineCount: number;
    isManualOnlyProcess: boolean;
    calculateActualOutput: (form:FormState)=>number;
    currentExtraFields: ExtraFieldDefinition[];
    extraData: Record<string,string>;
};

export function validateProcessForm(input: ValidationInput): string {
    const { loadingMasterData, loadingWorker, worker, form, deductions, activeNgOptions, selectedNg, selectedDeduction, usesMachineLineAccounting, isCvkMode, machineLines, usesMultiMachineLines, usesSingleMachine, getMachineProductOptions, scopedProductOptions, machineOptions, processCode, maxMachineCount, isManualOnlyProcess, calculateActualOutput, currentExtraFields, extraData } = input;
    if (loadingMasterData) return "Danh mục sản phẩm, máy hoặc lỗi NG đang tải. Vui lòng chờ hoàn tất.";
    if (
        loadingWorker
    ) {

        return "Thông tin nhân viên đang được tải";

    }


    if (
        !worker
        ||
        !form.workerCode
        ||
        !form.workerName
    ) {

        return "Không tìm thấy thông tin nhân viên";

    }


    const workDateError = validateWorkerWorkDate(
        form.workDate,
        getWorkerMinWorkDate(),
        getWorkerMaxWorkDate()
    );
    if (workDateError) return workDateError;


    if (!["A", "B", "C", "D"].includes(String(form.shift || "").trim().toUpperCase())) {
        return "Ca làm việc phải thuộc A, B, C hoặc D";
    }
    const sharedError = validateSharedReportNumbers({
        form,
        deductions,
        activeNgOptions,
        selectedNg,
        selectedDeduction,
        usesMachineLineAccounting,
        isCvkMode,
    });
    if (sharedError) return sharedError;
    if (processCode === "XLBV") {
        const kind = String(extraData.xlbv_classification || "").trim().toUpperCase();
        if (!["DIRECT", "INDIRECT", "OUTSIDE"].includes(kind)) return "XLBV: vui lòng chọn loại công việc.";
        if (kind === "DIRECT") {
            const raw = String(extraData.xlbv_eligible_hours ?? "").trim();
            const eligible = Number(raw.replace(",", "."));
            const actual = parseFlexibleTime(form.actualTime);
            if (!raw || !Number.isFinite(eligible) || eligible < 0 || !Number.isFinite(actual) || eligible > actual)
                return "XLBV: giờ đủ điều kiện phải từ 0 đến giờ làm thực tế.";
        } else if (!String(extraData.xlbv_work_description || "").trim()) {
            return "XLBV: công việc gián tiếp/bên ngoài phải có mô tả.";
        }
    }
    if (processCode === "GC" && usesMachineLineAccounting && !isCvkMode && !gcWorkerHours(form.gcWorkerTotalHours,form.gcWorkerDeductionHours)) return "Gia công: nhập tổng giờ công và khấu trừ công nhân từ 0 đến 12 giờ; khấu trừ không vượt tổng giờ.";
    if (selectedNg.includes("__otherNg") && !String(form.otherNgName || "").trim()) return "Vui lòng nhập tên NG khác trước khi nhập số lượng";
    if (selectedDeduction.includes("__otherDeduction") && !String(form.otherDeductionName || "").trim()) return "Vui lòng nhập lý do trừ giờ khác trước khi nhập số phút";
    for (const [index, line] of machineLines.entries()) {
        if (line.selectedDefects?.includes("__otherNg") && !String(line.otherNgName || "").trim()) return `Dòng máy ${index + 1}: vui lòng nhập tên NG khác`;
        if (line.selectedDeductions?.includes("__otherDeduction") && !String(line.otherDeductionName || "").trim()) return `Dòng máy ${index + 1}: vui lòng nhập lý do trừ giờ khác`;
    }


    if (!isCvkMode && !usesMultiMachineLines) {
        if (!form.productName.trim()) {
            return "Vui lòng chọn sản phẩm";
        }

        const eligibleProducts = usesSingleMachine
            ? getMachineProductOptions(form.machineNo)
            : filterProductsForSelection({ products: scopedProductOptions, mode: "MANUAL", machineOptions, useEncodedMachineSuffix: processCode === "GC" });
        const submittedCode = getFullProductCode(form.productName, eligibleProducts, processCode);
        const matchedProduct = eligibleProducts.find(
            (item) => item.product_code.trim().toLowerCase() === submittedCode.toLowerCase()
        );
        if (!matchedProduct) {
            return "Sản phẩm không có trong danh mục. Vui lòng chọn lại từ danh sách gợi ý";
        }
    }

    if (usesMultiMachineLines) {
        const machineLinesError = validateMachineLines({
            processCode,
            machineLines,
            maxMachines: maxMachineCount,
            allowZeroQuantity: isCvkMode,
            isMachineValid: (machineCode) => machineOptions.some(
                (item) => item.machine_code.trim().toLowerCase() === machineCode.trim().toLowerCase()
            ),
            isProductValid: (machineCode, productCode) => {
                const options = getMachineProductOptions(machineCode);
                const canonical = getFullProductCode(productCode, options, processCode);
                return options.some((item) => item.product_code.trim().toLowerCase() === canonical.toLowerCase());
            },
        });
        if (machineLinesError) return machineLinesError;
    } else if (usesSingleMachine) {
        if (!form.machineNo.trim() && processCode !== "DO") return "Vui lòng chọn số máy";
        const matchedMachine = machineOptions.find(
            (item) => item.machine_code.trim().toLowerCase() === form.machineNo.trim().toLowerCase()
        );
        if (form.machineNo.trim() && !matchedMachine) return "Máy không có trong danh mục. Vui lòng chọn lại từ danh sách gợi ý";
    }

    if (isManualOnlyProcess && (form.machineNo.trim() || machineLines.some((line) => line.machineCode.trim()))) {
        return "Công đoạn làm tay không được chứa dữ liệu máy";
    }


    if (!usesMachineLineAccounting) {
        if (!Number.isFinite(parseFlexibleTime(form.actualTime)) || parseFlexibleTime(form.actualTime) <= 0) {
            return "Thời gian làm việc thực tế phải là số hợp lệ lớn hơn 0";
        }

        if (Number(form.actualMinutes || 0) > 59) {
            return "Số phút làm thực tế phải từ 0 đến 59";
        }

        const actualMinutes = Math.round(parseFlexibleTime(form.actualTime) * 60);
        const deductionMinutes = Math.round(parseFlexibleTime(form.deductionTime) * 60);
        if (!Number.isFinite(deductionMinutes) || deductionMinutes < 0) {
            return "Thời gian trừ không hợp lệ";
        }
        if (actualMinutes + deductionMinutes > MAX_TOTAL_WORK_MINUTES) {
            return "Thời gian thực tế + thời gian trừ không được vượt quá 12 giờ";
        }
        if (!Number.isFinite(parseFlexibleTime(form.totalTime)) || parseFlexibleTime(form.totalTime) < 0 || parseFlexibleTime(form.totalTime) > 12) {
            return "Tổng thời gian phải từ 0 đến 12 giờ";
        }
    }



    if (!isCvkMode && (
        Number(
            form.standardOutput
            ||
            0
        ) <= 0
    )) {

        return "Định mức phải lớn hơn 0";

    }


    if (
        Number(
            form.actualOutput
            ||
            0
        )
        <
        0
    ) {

        return "Sản lượng thực tế không hợp lệ";

    }


    const totalDefects = calculateNgTotal(form, activeNgOptions);


    if (
        totalDefects
        !==
        Number(
            form.ttNg
            ||
            0
        )
    ) {

        return "TT NG phải bằng tổng số lượng các lỗi NG";

    }


    // GC machine-line reports calculate actual output independently for each
    // machine/product line. The parent form's aggregate must not be checked
    // against the single-product formula used by manual reports.
    if (!usesMachineLineAccounting && Number(form.actualOutput || 0) !== calculateActualOutput(form)) {
        return "Thực tế phải bằng TT OK cộng TT NG";
    }

    const missingExtraField = currentExtraFields.find(
        (field) => field.required && !String(extraData[field.key] || "").trim()
    );
    if (missingExtraField) {
        return `Vui lòng nhập ${missingExtraField.label}`;
    }

    return "";
}
