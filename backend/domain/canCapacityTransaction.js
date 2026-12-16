'use strict';
const {checkCanDuration}=require('./canParticipationPolicy');
const {PROCESS_IDS,normalizeProcessId}=require('./processMachinePolicy');
// These primitives require the caller to own the transaction and acquire
// all canonical worker/machine keys before reading occupancy.
function productionDay(value) {
 const day=value instanceof Date&&Number.isFinite(value.getTime())?value.toISOString().slice(0,10):String(value??'').slice(0,10);
 const ms=Date.parse(day+'T00:00:00Z');
 return /^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===day?day:'';
}
function canCapacityScopes({workerId,machineLines,workDate,shift}) {
 const date=productionDay(workDate),shiftKey=String(shift??'').trim().toUpperCase();
 if(!date||!['A','B','C','D'].includes(shiftKey)||!Array.isArray(machineLines)||machineLines.length!==1)
  throw Object.assign(new Error('CAN/EP: thiếu phạm vi khóa hợp lệ'),{status:422,code:'CAN_CAPACITY_SCOPE_INVALID',isPublic:true});
 const identities=canIdentityKeys({workerId,machineLines});
 // Keep the broad identity locks during migration: existing edit/restore
 // writers still use canIdentityKeys. Scoped keys supplement, not replace them.
 return [...new Set([...identities,...identities.map(key=>key+':'+date+':'+shiftKey)])].sort();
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
// Caller must acquire canCapacityScopes on the SAME transaction connection
// before this read, and retain those locks through persistence and commit.
// This helper does not open, commit or roll back a transaction.
async function checkCanCapacity({query,machineLines,workerId,workDate,shift,totalTime,actualTime,deductionTime,excludeTempReportId=null,excludeApprovedReportId=null,processId=8}) {
 const invalid=reason=>({valid:false,reason,errors:{machine_lines:'CAN/EP: '+reason}});
 if(!Array.isArray(machineLines)||machineLines.length!==1)return invalid('DURATION_SCOPE_INVALID');
 const line=machineLines[0];
 const day=productionDay(workDate),shiftKey=String(shift??'').trim().toUpperCase();
 const machine=String(line.machine_code??'').trim().toUpperCase(),machineId=Number(line.machine_id)||0;
 const incoming={...line,total_time:totalTime,actual_time:actualTime,deduction_time:deductionTime};
 const preliminary=checkCanDuration({incoming,workerId,workDate:day,shift:shiftKey});
 if(!preliminary.valid)return invalid(preliminary.reason);
 const rows=[];
 const normalized=normalizeProcessId(processId);
 if(![PROCESS_IDS.CAN,PROCESS_IDS.EP].includes(normalized))return invalid('DURATION_SCOPE_INVALID');
 const ids=normalized===PROCESS_IDS.EP?'7,60003':'8,60002';
 const read=async(temp)=>{
  const table=temp?'production_reports_temp':'production_reports';
  const child=temp?'production_temp_machine_lines':'production_report_machine_lines';
  const fk=temp?'temp_report_id':'report_id';
  const exclude=temp?excludeTempReportId:excludeApprovedReportId;
  const status=temp?"r.status NOT IN ('deleted','rejected','approved')":"r.status='approved'";
  return query(`SELECT '${temp?'temp':'approved'}' source,r.id report_id,r.worker_id,
 DATE_FORMAT(r.work_date,'%Y-%m-%d') work_date,r.shift,r.total_time,r.actual_time,r.deduction_time,
 COALESCE(l.machine_code,r.machine_no) machine_code,l.machine_id,
 l.machine_time_hours,NULL AS actual_time_hours,l.deduction_time_hours,
 l.participation_start_at,l.participation_end_at
 FROM ${table} r LEFT JOIN ${child} l ON l.${fk}=r.id
 WHERE r.process_id IN (${ids}) AND ${status}
 AND (
   (r.work_date=? AND UPPER(TRIM(r.shift))=?)
   OR (l.participation_start_at IS NOT NULL AND l.participation_end_at IS NOT NULL
       AND l.participation_start_at < ? AND l.participation_end_at > ?)
 )
 AND (r.worker_id=? OR (l.machine_id=? AND ?>0) OR UPPER(TRIM(COALESCE(l.machine_code,r.machine_no)))=?)
 ${exclude!=null?'AND r.id<>?':''} FOR UPDATE`,
 [day,shiftKey,incoming.participation_end_at ?? null,incoming.participation_start_at ?? null,Number(workerId),machineId,machineId,machine,...(exclude!=null?[Number(exclude)]:[])]);
 };
 rows.push(...await read(true),...await read(false));
 const result=checkCanDuration({incoming,workerId,rows,workDate:day,shift:shiftKey,excludeTempReportId,excludeApprovedReportId});
 return {...result,errors:result.valid?{}:{machine_lines:result.reason==='DURATION_LIMIT_EXCEEDED'?'CAN/EP: tổng thời lượng máy hoặc công nhân vượt 12 giờ trong ngày/ca.':result.reason==='PARTICIPATION_OVERLAP'?'CAN/EP: khoảng thời gian máy hoặc công nhân bị chồng lấn.':'CAN/EP: thiếu hoặc không nhất quán dữ liệu thời lượng ('+result.reason+').'}};
}
module.exports={canCapacityScopes,canIdentityKeys,checkCanCapacity};
