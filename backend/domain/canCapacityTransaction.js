'use strict';
const {validateCanParticipation}=require('./factoryMachineRuleService');
const {canInterval}=require('./canParticipationPolicy');
const {PROCESS_IDS,normalizeProcessId}=require('./processMachinePolicy');
// These primitives require the caller to own the transaction and acquire
// all canonical worker/machine keys before reading occupancy.
function canCapacityScopes({workerId,machineLines,workDate,shift}) {
 const worker=Number(workerId),date=String(workDate??'').slice(0,10),shiftKey=String(shift??'').trim().toUpperCase();
 if(!Number.isSafeInteger(worker)||worker<=0||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!shiftKey||!Array.isArray(machineLines)||machineLines.length!==1||!canInterval(machineLines[0])) throw Object.assign(new Error('Cán: thiếu phạm vi khóa hợp lệ'),{status:422,code:'CAN_CAPACITY_SCOPE_INVALID',isPublic:true});
 const line=machineLines[0],machine=String(line.machine_code??'').trim().toUpperCase(),machineId=Number(line.machine_id);
 if(!machine)throw Object.assign(new Error('Cán: thiếu máy'),{status:422,code:'CAN_CAPACITY_SCOPE_INVALID',isPublic:true});
 // Date-independent keys also serialize intervals crossing midnight.
 return [...new Set(['can-capacity:worker:'+worker,'can-capacity:machine-code:'+machine,...(Number.isSafeInteger(machineId)&&machineId>0?['can-capacity:machine-id:'+machineId]:[])])].sort();
}
// Lock identities even for an old snapshot without interval. This does not
// invent an interval or authorize a new assignment.
function canIdentityKeys({workerId,machineLines}) {
 const worker=Number(workerId);
 if(!Number.isSafeInteger(worker)||worker<=0||!Array.isArray(machineLines)||!machineLines.length) throw Object.assign(new Error('Cán: thiếu phạm vi khóa'),{status:422,code:'CAN_CAPACITY_SCOPE_INVALID',isPublic:true});
 const keys=['can-capacity:worker:'+worker];
 for(const line of machineLines){
  const code=String(line.machine_code??'').trim().toUpperCase(),id=Number(line.machine_id);
  if(!code)throw Object.assign(new Error('Cán: thiếu máy'),{status:422,code:'CAN_CAPACITY_SCOPE_INVALID',isPublic:true});
  keys.push('can-capacity:machine-code:'+code);
  if(Number.isSafeInteger(id)&&id>0)keys.push('can-capacity:machine-id:'+id);
 }
 return [...new Set(keys)].sort();
}
async function checkCanCapacity({query,machineLines,workerId,excludeTempReportId=null,excludeApprovedReportId=null,processId=8}) {
 const line=machineLines[0];
 const machine=String(line.machine_code??'').trim().toUpperCase(),machineId=Number(line.machine_id)||0;
 const rows=[];
 // Known intervals can cross dates or shifts. Legacy intervals conservatively
 // occupy their recorded work date; callers must supply the work date below.
 const read=async(temp)=>{
  const table=temp?'production_reports_temp':'production_reports';
  const child=temp?'production_temp_machine_lines':'production_report_machine_lines';
  const fk=temp?'temp_report_id':'report_id';
  const exclude=temp?excludeTempReportId:excludeApprovedReportId;
  const status=temp?"r.status NOT IN ('deleted','rejected','approved')":"r.status<>'deleted'";
  return query(`SELECT r.worker_id,r.work_date,COALESCE(l.machine_code,r.machine_no) machine_code,l.machine_id,
 CAST(l.participation_start_at AS CHAR) participation_start_at,CAST(l.participation_end_at AS CHAR) participation_end_at
 FROM ${table} r LEFT JOIN ${child} l ON l.${fk}=r.id
 WHERE r.process_id IN (${normalizeProcessId(processId)===PROCESS_IDS.EP?'7,60003':'8,60002'}) AND ${status}
 AND (r.worker_id=? OR (l.machine_id=? AND ?>0) OR UPPER(TRIM(COALESCE(l.machine_code,r.machine_no)))=?)
 ${exclude?'AND r.id<>?':''} FOR UPDATE`,
 [Number(workerId),machineId,machineId,machine,...(exclude?[Number(exclude)]:[])]);
 };
 rows.push(...await read(true),...await read(false));
 const interval=canInterval(line);
 const day=ms=>new Date(ms).toISOString().slice(0,10);
 const startDay=day(interval.start),endDay=day(interval.end-1);
 const relevant=rows.filter(row=>{
  if(canInterval(row))return true;
  const date=row.work_date instanceof Date?row.work_date.toISOString().slice(0,10):String(row.work_date??'').slice(0,10);
  // A legacy report dated the preceding day may have crossed midnight.
  return !/^\d{4}-\d{2}-\d{2}$/.test(date)||(date>=day(interval.start-86400000)&&date<=endDay);
 });
 return validateCanParticipation({machineLines,workerId,occupied:relevant});
}
module.exports={canCapacityScopes,canIdentityKeys,checkCanCapacity};
