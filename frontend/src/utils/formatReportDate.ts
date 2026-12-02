/** Format report date text without timezone conversion. Preserve caller-specific empty labels. */
export function formatReportDate(value?: string | null, emptyLabel = "---"): string {
    if (!value) return emptyLabel;
    const [year, month, day] = value.split("T")[0].split("-");
    return year && month && day ? `${day}/${month}/${year}` : value;
}
