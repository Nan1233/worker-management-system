// Format server-authoritative per-process scores, without deriving points from
// rounded display percentages or pooling distinct processes.
export function monthlyProcessBreakdowns(payload: Record<string, unknown>) {
  const result = new Map<string, string[]>();
  const names: Record<string, string> = { GC: "GC", MAI: "Mài", DO: "Đo", K1: "Kiểm 1", K2: "Kiểm 2", CAN: "Cán", EP: "Ép", XLBV: "Xử lý bavia", SX3: "Sản xuất 3" };
  for (const key of ["gc_monthly_summary", "mai_do_monthly_summary", "inspection_monthly_summary", "common_process_monthly_summary"]) {
    const rows = payload[key];
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const code = String(row?.worker_code || "").trim();
      const processCode = String(row?.process_code || "").trim().toUpperCase();
      const percent = row?.percent == null || row.percent === "" ? NaN : Number(row.percent);
      if (!code || !names[processCode]) continue;
      if (!Number.isFinite(percent) || percent < 0) {
        if (["CAN", "EP"].includes(processCode)) {
          const parts = result.get(code) || [];
          parts.push(`${names[processCode]} — (chưa xác định điểm)`);
          result.set(code, parts);
        }
        continue;
      }
      const score = row?.score == null || row.score === "" ? NaN : Number(row.score);
      const suffix = Number.isFinite(score) ? ` (${score} điểm)` : "";
      const parts = result.get(code) || [];
      parts.push(`${names[processCode]} ${percent.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%${suffix}`);
      result.set(code, parts);
    }
  }
  return result;
}
