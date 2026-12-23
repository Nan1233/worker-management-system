'use strict';
const query=(...args)=>require('./productionTempModelShared').query(...args);
// Transaction ownership and authorization belong to the caller.
// Existing request identity is worker-scoped, not globally unique.
// Use exact UTF-8 bytes so case-sensitive client request identities are not merged.
function groupKey(workerId, requestId) {
  if (!Number.isSafeInteger(Number(workerId)) || Number(workerId)<=0 ||
      typeof requestId!=='string' || !requestId.trim() || requestId!==requestId.trim() ||
      Array.from(requestId).length>120 || Buffer.byteLength(requestId,'utf8')>480)
    throw invalid('GC_GROUP_ID_INVALID');
  return [Number(workerId),Buffer.from(requestId,'utf8')];
}
function invalid(code) {
  return Object.assign(new Error(code),{code,status:422,isPublic:true});
}
function hours(value, maxHours = 12) {
  if(value===null)return null;
  if((typeof value!=='number' && (typeof value!=='string'||!/^\d+(?:\.\d{1,4})?$/.test(value))) ||
      !Number.isFinite(Number(value)) || Number(value)<0 || Number(value)>maxHours ||
      Math.abs(Number(value)*10000-Math.round(Number(value)*10000))>1e-7)
    throw invalid('GC_HOURS_INVALID');
  return Number(value);
}
function netHours(gross,deduction,maxHours=12) {
  gross=hours(gross,maxHours);deduction=hours(deduction,maxHours);
  if(gross===null||deduction===null)return null;
  if(deduction>gross)throw invalid('GC_DEDUCTION_EXCEEDS_GROSS');
  return Math.round((gross-deduction)*10000)/10000;
}
function scope({processId,workDate,shift}) {
  const day=String(workDate??''),ms=Date.parse(day+'T00:00:00Z');
  if(Number(processId)!==1 || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(ms) ||
    new Date(ms).toISOString().slice(0,10)!==day || !['A','B','C','D'].includes(shift))
    throw invalid('GC_GROUP_SCOPE_INVALID');
  return [1,day,shift];
}
async function readWorkerGroup(executor,workerId,requestId,{lock=false}={}) {
  const rows=await query(executor,'SELECT worker_id,gc_group_request_id,process_id,work_date,shift,worker_total_hours,worker_deduction_hours,group_version FROM gc_worker_report_groups WHERE worker_id=? AND gc_group_request_id=?'+(lock?' FOR UPDATE':''),groupKey(workerId,requestId));
  return rows[0]??null;
}
async function createWorkerGroup(connection,input) {
  const key=groupKey(input.workerId,input.requestId), dimensions=scope(input);
  const gross=hours(input.workerTotalHours),deduction=hours(input.workerDeductionHours);
  netHours(gross,deduction);
  // Plain INSERT: a duplicate key must fail, never silently overwrite another group.
  await query(connection,'INSERT INTO gc_worker_report_groups (worker_id,gc_group_request_id,process_id,work_date,shift,worker_total_hours,worker_deduction_hours) VALUES (?,?,?,?,?,?,?)',[...key,...dimensions,gross,deduction]);
}
async function updateWorkerGroupHours(connection,input) {
  const key=groupKey(input.workerId,input.requestId), dimensions=scope(input);
  const gross=hours(input.workerTotalHours),deduction=hours(input.workerDeductionHours);
  netHours(gross,deduction);
  const row=await readWorkerGroup(connection,input.workerId,input.requestId,{lock:true});
  const day=row?.work_date instanceof Date?row.work_date.toISOString().slice(0,10):String(row?.work_date??'').slice(0,10);
  if(!row||Number(row.process_id)!==dimensions[0]||day!==dimensions[1]||row.shift!==dimensions[2])
    throw invalid('GC_GROUP_SCOPE_INVALID');
  const expected=input.expectedVersion;
  if((typeof expected!=='number'&&typeof expected!=='string')||!/^\d+$/.test(String(expected))||!Number.isSafeInteger(Number(expected))||Number(expected)<1)
    throw invalid('GC_GROUP_VERSION_REQUIRED');
  const conflict=()=>Object.assign(new Error('Phiên bản nhóm GC đã thay đổi'),{status:409,code:'GC_GROUP_VERSION_CONFLICT',isPublic:true});
  if(Number(row.group_version)!==Number(expected))throw conflict();
  const result=await query(connection,'UPDATE gc_worker_report_groups SET worker_total_hours=?,worker_deduction_hours=?,group_version=group_version+1 WHERE worker_id=? AND gc_group_request_id=? AND group_version=?',[gross,deduction,...key,Number(expected)]);
  if(Number(result?.affectedRows)!==1)throw conflict();
  return {worker_total_hours:gross,worker_deduction_hours:deduction,group_version:Number(expected)+1};
}
async function readPhysicalEvent(executor,eventId,{lock=false}={}) {
  if(!Number.isSafeInteger(Number(eventId))||Number(eventId)<=0)throw invalid('GC_EVENT_ID_INVALID');
  const rows=await query(executor,'SELECT id,machine_time_hours,physical_deduction_hours FROM machine_production_events WHERE id=? AND process_id=1'+(lock?' FOR UPDATE':''),[Number(eventId)]);
  return rows[0]??null;
}
async function updatePhysicalDeduction(connection,eventId,value) {
  const event=await readPhysicalEvent(connection,eventId,{lock:true});
  if(!event)throw invalid('GC_EVENT_ID_INVALID');
  const deduction=hours(value,99999999.9999);
  netHours(event.machine_time_hours,deduction,99999999.9999);
  await query(connection,'UPDATE machine_production_events SET physical_deduction_hours=? WHERE id=? AND process_id=1',[deduction,Number(eventId)]);
}
module.exports={groupKey,netHours,readWorkerGroup,createWorkerGroup,updateWorkerGroupHours,readPhysicalEvent,updatePhysicalDeduction};
