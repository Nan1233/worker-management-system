export const statusText = (status: string) => status === "active" ? "Đang hoạt động" : "Ngừng hoạt động";

export function processIds(value?: string | number[] | null): number[] {
    const positiveIds = (items: unknown[]) => [...new Set(items.map(Number).filter(id => Number.isInteger(id) && id > 0))];
    if (Array.isArray(value)) return positiveIds(value);
    const raw = String(value || "").trim();
    if (!raw) return [];
    try {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) return positiveIds(parsed);
    } catch { /* Legacy data can contain a comma-separated list. */ }
    return positiveIds(raw.split(/[;,]/));
}
