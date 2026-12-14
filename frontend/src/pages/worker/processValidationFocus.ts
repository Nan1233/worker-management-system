// Resolve field-specific errors before the generic machine label prefix.
// Focus synchronously: a delayed callback can steal focus during the next
// controlled input edit, including a correction immediately after rejection.
export function focusProcessValidationTarget(
    message: string,
    usesMultiMachineLines: boolean,
    setShowNg: (value: boolean) => void,
    setShowDeduction: (value: boolean) => void,
) {
    const normalized = message.toLowerCase();
    let selector = "";
    let row: Element | undefined;
    if (usesMultiMachineLines) {
        const cards = Array.from(document.querySelectorAll(".machine-line"));
        const prefix = message.match(/^(?:Máy|Dòng máy)\s+(.+?):/i)?.[1]?.trim();
        if (prefix) {
            // Match the displayed machine code before interpreting a number as
            // a row index (machine codes themselves may be numeric).
            row = cards.find(card => card.querySelector(".machine-card-title-wrap div > span")?.textContent?.trim() === prefix);
            if (!row && /^\d+$/.test(prefix)) row = cards[Number(prefix) - 1];
        }
        row ??= cards[0];
    }
    if (normalized.includes("ngày làm việc")) selector = "#workerWorkDate";
    else if (normalized.includes("ca làm việc")) selector = 'input[name="shift"]';
    else if (normalized.includes("tổng chi tiết lỗi") || normalized.includes("thiếu số lượng chi tiết ng")) selector = usesMultiMachineLines ? ".machine-quantity-ng input" : "#ttNg";
    else if (normalized.includes("ok và ng") || normalized.includes("ok hoặc ng") || normalized.includes("kg không âm") || normalized.includes("kqsx phải bằng")) selector = usesMultiMachineLines ? ".machine-quantity-ok input" : "#ttOk";
    else if (normalized.includes("thời gian") || normalized.includes("số phút") || normalized.includes("giờ và phút") || normalized.includes("giờ phải")) selector = usesMultiMachineLines ? '[data-machine-time-part="hours"]' : ".worker-time-parts input";
    else if (normalized.includes("sản phẩm")) selector = usesMultiMachineLines ? '[id^="machineProduct-"]' : "#productName";
    else if (normalized.includes("tt ok") || normalized.includes("sản lượng")) selector = usesMultiMachineLines ? ".machine-quantity-ok input" : "#ttOk";
    else if (/(?:^|[^a-z])(?:tt ng|lỗi ng|tổng ng)(?:$|[^a-z])/i.test(normalized)) selector = usesMultiMachineLines ? ".machine-quantity-ng input" : "#ttNg";
    else if (normalized.includes("máy")) selector = usesMultiMachineLines ? '[id^="machineNo-"]' : "#machineNo";

    if (/(?:^|[^a-z])(?:tt ng|lỗi ng|tổng ng|ng)(?:$|[^a-z])/i.test(normalized)) setShowNg(true);
    if (normalized.includes("trừ")) setShowDeduction(true);
    if (!selector) return;
    const scope = row && !selector.startsWith("#worker") && !selector.startsWith("input[name") ? row : document;
    let element = scope.querySelector<HTMLElement>(selector);
    // When the combined OK/NG error points to a valid OK but invalid NG,
    // prefer the actual invalid number control, including step mismatch.
    if (row && selector === ".machine-quantity-ok input") {
        const invalid = row.querySelector<HTMLInputElement>(".machine-quantity-ok input:invalid, .machine-quantity-ng input:invalid");
        if (invalid) element = invalid;
    }
    if (!element?.isConnected) return;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ behavior: "auto", block: "center" });
}
