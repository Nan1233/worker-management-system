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
// Duration admission is scoped to one production date and shift. It does not
// establish actual simultaneity, nor derive worker hours from machine hours.
const MAX_SHIFT_HOURS = 12;
const code = value => String(value??'').trim().toUpperCase();
function dateKey(value) {
  const day=value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString().slice(0,10) : String(value??'').slice(0,10);
  const ms=Date.parse(day+'T00:00:00Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===day ? day : '';
}
function hours(value) {
  if(typeof value!=='number' && (typeof value!=='string'||!/^\d+(?:\.\d+)?$/.test(value.trim())))return null;
  const n=Number(value);
  return Number.isFinite(n)&&n>=0?n:null;
}
function sameMachine(a,b) {
  return (Number(a.machine_id)>0&&Number(a.machine_id)===Number(b.machine_id))||
    (!!code(a.machine_code)&&code(a.machine_code)===code(b.machine_code));
}
function durationBudget(row,kind) {
  // machine_time_hours is already gross; total_time is the independent
  // parent worker gross duration. Never add deductions a second time.
  const gross=hours(kind==='machine'?row.machine_time_hours:row.total_time);
  const deductionValue=kind==='machine'?row.deduction_time_hours:row.deduction_time;
  const actualValue=kind==='machine'?row.actual_time_hours:row.actual_time;
  const deduction=deductionValue==null?null:hours(deductionValue);
  const actual=actualValue==null?null:hours(actualValue);
  if(gross===null||(deductionValue!=null&&deduction===null)||(actualValue!=null&&actual===null)||
      (deduction!==null&&deduction>gross+1e-9)||(actual!==null&&actual>gross+1e-9)||
      (actual!==null&&deduction!==null&&actual+deduction>gross+1e-9))return null;
  return gross;
}
function checkCanDuration({incoming,workerId,rows=[],workDate=incoming?.work_date,shift=incoming?.shift,excludeTempReportId=null,excludeApprovedReportId=null}) {
  const day=dateKey(workDate),shiftCode=code(shift);
  const invalid=(reason)=>({valid:false,reason});
  if(!incoming||!Number.isSafeInteger(Number(workerId))||Number(workerId)<=0||!code(incoming.machine_code)||
      !day||!['A','B','C','D'].includes(shiftCode)||!Array.isArray(rows))return invalid('DURATION_SCOPE_INVALID');
  let machineHours=durationBudget(incoming,'machine'),workerHours=durationBudget(incoming,'worker');
  if(machineHours===null||workerHours===null)return invalid('DURATION_DATA_REQUIRED');
  // Exclusion must specify report namespace and ID; numeric IDs alone can
  // collide between approved and pending tables.
  const seen=new Map();
  const incomingInterval=canProductionInterval(incoming,day,shiftCode);
  for(const row of rows){
    const sameWorker=Number(row.worker_id)===Number(workerId),machineMatches=sameMachine(incoming,row);
    if(!sameWorker&&!machineMatches)continue;
    const source=row.source,reportId=Number(row.report_id);
    if((source==='temp'&&excludeTempReportId!=null&&reportId===Number(excludeTempReportId))||
       (source==='approved'&&excludeApprovedReportId!=null&&reportId===Number(excludeApprovedReportId)))continue;
    const rowDay=dateKey(row.work_date),rowShift=code(row.shift);
    if(!rowDay||!['A','B','C','D'].includes(rowShift))return invalid('DURATION_SCOPE_UNKNOWN');
    // Physical participation overlap is independent of report attribution.
    // A report anchored to one production date/shift may legitimately cross
    // midnight, so compare known intervals before filtering the duration budget
    // to the selected production date/shift.
    const previous=canProductionInterval(row,rowDay,rowShift);
    if(incomingInterval&&previous&&previous.start<incomingInterval.end&&incomingInterval.start<previous.end)return invalid('PARTICIPATION_OVERLAP');
    if(rowDay!==day||rowShift!==shiftCode)continue;
    // Same-scope legacy rows without a provable interval are unknown occupancy,
    // not permission to admit another worker/machine assignment. Fail closed.
    if(incomingInterval&&!previous)return invalid('DURATION_SCOPE_UNKNOWN');
    const m=machineMatches?durationBudget(row,'machine'):0;
    const w=sameWorker?durationBudget(row,'worker'):0;
    if(m===null||w===null)return invalid('DURATION_DATA_REQUIRED');
    // CAN/EP admit one machine per report. Repeated joined copies of the
    // same report must not count twice; inconsistent copies fail closed.
    if(['temp','approved'].includes(source)&&Number.isSafeInteger(reportId)&&reportId>0){
      const key=source+':'+reportId,signature=JSON.stringify([m,w,Number(row.worker_id),code(row.machine_code),Number(row.machine_id)||0]);
      if(seen.has(key)){if(seen.get(key)!==signature)return invalid('DURATION_DATA_INCONSISTENT');continue;}
      seen.set(key,signature);
    }
    machineHours+=m;workerHours+=w;
  }
  const valid=machineHours<=MAX_SHIFT_HOURS+1e-9&&workerHours<=MAX_SHIFT_HOURS+1e-9;
  return {valid,reason:valid?null:'DURATION_LIMIT_EXCEEDED',machineHours,workerHours};
}
function canConflicts(incoming, workerId, rows, scope={}) {
  // New duration-aware callers supply the production scope and independent
  // totals. Missing timestamps alone are not a conflict.
  if(scope.workDate!=null||scope.shift!=null||incoming?.work_date!=null||incoming?.shift!=null||!canInterval(incoming)){
    return !checkCanDuration({...scope,incoming,workerId,rows}).valid;
  }
  // Compatibility for legacy interval-only callers. Known intervals retain
  // their old exact check until transactional readers provide duration data.
  const interval=canInterval(incoming);
  return rows.some(row=>{
    if(Number(row.worker_id)!==Number(workerId)&&!sameMachine(incoming,row))return false;
    const previous=canInterval(row);
    // Old readers lack production scope and independent totals. Reject
    // insufficient evidence, not the mere absence of a timestamp.
    return previous ? previous.start<interval.end&&interval.start<previous.end :
      !checkCanDuration({incoming,workerId,rows:[row]}).valid;
  });
}
// Owner-approved CAN rule: the selected production date anchors the
// interval's start; crossing midnight never changes report attribution.
// Shift is a classification, not a fixed clock window.
function canProductionInterval(line,workDate,shift){
 const interval=canInterval(line);
 const day=workDate instanceof Date?workDate.toISOString().slice(0,10):String(workDate??'').slice(0,10);
 const start=Date.parse(day+'T00:00:00Z');
 if(!interval||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(start)||new Date(start).toISOString().slice(0,10)!==day||
    interval.start<start||interval.start>=start+86400000||
    !['A','B','C','D'].includes(String(shift??'').trim().toUpperCase()))return null;
 return interval;
}
module.exports={parseCanTime,canInterval,canConflicts,canProductionInterval,checkCanDuration};
