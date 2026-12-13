type PendingQuantity = { actual_output?: unknown; tt_ok?: unknown; tt_ng?: unknown; process_code?: string; process_id?: number | string };
export function reportTotal(report: PendingQuantity): number | null {
  const raw=report.actual_output;
  const can=String(report.process_code ?? "").trim().toUpperCase()==="CAN" || [8,60002].includes(Number(report.process_id));
  // A missing or invalid saved total is unavailable, not a reconstructed zero.
  // Preserve CAN kilograms and whole-piece semantics for other processes.
  if(typeof raw!=="number" && typeof raw!=="string") return null;
  const value=String(raw).trim();
  if(!(can ? /^\d+(?:\.\d{1,2}0*)?$/ : /^\d+(?:\.0+)?$/).test(value)) return null;
  const n=Number(value);
  return Number.isSafeInteger(Math.round(n*(can?100:1))) && n>=0 ? n : null;
}
