import type { MachineLineState } from "./processPageConfig";

export function buildApprovedGcDurationEdits(machineLines: readonly MachineLineState[], sourceLines: readonly { id?: unknown; deduction_time_hours?: unknown }[]) {
  const edits=machineLines.map(line=>{const raw=sourceLines.find((item)=>Number(item.id)===Number(line.id));return {id:Number(line.id),machine_time_hours:Number(line.hours||0)+Number(line.minutes||0)/60+Number(raw?.deduction_time_hours??0)};});
  if(edits.some(line=>!Number.isSafeInteger(line.id)||line.id<=0||!Number.isFinite(line.machine_time_hours)||line.machine_time_hours<=0||line.machine_time_hours>12)) return null;
  return edits;
}
