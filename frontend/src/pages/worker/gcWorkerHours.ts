// GC attendance is entered once, independently of machine durations.
export function gcWorkerHours(total: string, deduction: string) {
    const parse = (raw: string) => {
        const value = String(raw ?? "").trim().replace(",", ".");
        if (!/^\d+(?:\.\d{1,4})?$/.test(value) || Number(value) > 12) return null;
        return Number(value);
    };
    const gross = parse(total), deducted = parse(deduction);
    if (gross === null || deducted === null || deducted > gross) return null;
    return { worker_total_hours: gross, worker_deduction_hours: deducted, net: Math.round((gross - deducted) * 10000) / 10000 };
}
