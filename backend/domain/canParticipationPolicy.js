'use strict';
// CAN uses half-open participation intervals in factory wall-clock time.
// Missing legacy intervals are unknown, not zero-duration reservations.
function parseCanTime(value) {
  if (value instanceof Date) return value.getTime();
  const raw=String(value??'').trim().replace(' ','T').replace(/Z$/,'');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/.test(raw)) return NaN;
  const ms=Date.parse(raw+'Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,19)!==raw.slice(0,19)) return NaN;
  return ms;
}
function canInterval(line) {
  const start=parseCanTime(line?.participation_start_at),end=parseCanTime(line?.participation_end_at);
  return Number.isFinite(start)&&Number.isFinite(end)&&end>start&&end-start<=12*3600000 ? {start,end} : null;
}
function canConflicts(incoming, workerId, rows) {
  const interval=canInterval(incoming);
  if (!interval) return true;
  const code=v=>String(v??'').trim().toUpperCase();
  return rows.some(row=>{
    const sameWorker=Number(row.worker_id)===Number(workerId);
    const sameMachine=(Number(incoming.machine_id)>0&&Number(row.machine_id)===Number(incoming.machine_id))||
      (!!code(incoming.machine_code)&&code(row.machine_code)===code(incoming.machine_code));
    if (!sameWorker&&!sameMachine) return false;
    const previous=canInterval(row);
    return !previous || previous.start<interval.end&&interval.start<previous.end;
  });
}
module.exports={parseCanTime,canInterval,canConflicts};
