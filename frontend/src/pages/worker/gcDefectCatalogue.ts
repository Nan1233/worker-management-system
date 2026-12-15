type NgOption = { key: string; code: string; label: string; defect_name?: string };

const normalize = (value: unknown) => String(value ?? "").trim().toUpperCase();
const isKtc = (option: NgOption) => /^KTC_DEF_GC_/i.test(normalize(option.code));
const group = (option: NgOption) => normalize(option.defect_name || option.label).match(/^(CAT|LONG)\d+(?=\s|[-–—:]|$)/)?.[1];

export function gcDefectOptions<T extends NgOption>(options: T[], operation: "CUT" | "LONG", selected: readonly string[] = []): T[] {
    const expected = operation === "CUT" ? "CAT" : "LONG";
    // Only the DB-backed KTC catalogue supplies new choices. Existing selected
    // historical rows remain visible with their original ID and stored quantity.
    return options.filter(option => option.key === "__otherNg" ||
        (isKtc(option) && group(option) === expected) ||
        (!isKtc(option) && selected.includes(option.key)));
}

export function gcDefectLabel(option: NgOption): string {
    if (option.key === "__otherNg") return "NG khác";
    return String(option.defect_name || option.label || option.code).trim();
}
