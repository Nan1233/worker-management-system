'use strict';
const {query}=require('../models/gcAccountingQuery');
const {readWorkerGroup,netHours}=require('../models/gcAccountingModel');
function parseGroupExtra(value){
 if(value == null || value === '') return {valid:true,extra:{}};
 if(typeof value === 'string'){
  try { value=JSON.parse(value); } catch { return {valid:false,extra:null}; }
 }
 return value && typeof value === 'object' && !Array.isArray(value)
  ? {valid:true,extra:value}
  : {valid:false,extra:null};
}
function groupId(report){
 const parsed=parseGroupExtra(report?.extra_data);
 const id=parsed.extra?.gc_group_request_id;
 return parsed.valid && typeof id==='string' && id.length>0 ? id : null;
}
async function loadGcAccounting(executor,report,lines,{lock=false}={}){
 if(Number(report.process_id)!==1||String(report.operation_mode).toUpperCase()!=='MACHINE')return undefined;
 const id=groupId(report);
 const group=id?await readWorkerGroup(executor,report.worker_id,id,{lock}):null;
 const events=[];
 const ids=[...new Set(lines.map(l=>Number(l.machine_event_id)).filter(n=>Number.isSafeInteger(n)&&n>0))].sort((a,b)=>a-b);
 const rows=ids.length?await query(executor,'SELECT id,machine_time_hours,physical_deduction_hours,physical_counted_output,physical_total_output,physical_ok_quantity,physical_ng_quantity,updated_at FROM machine_production_events WHERE process_id=1 AND id IN ('+ids.map(()=>'?').join(',')+') ORDER BY id'+(lock?' FOR UPDATE':''),ids):[];
 const byId=new Map(rows.map(row=>[Number(row.id),row]));
 for(const eventId of ids){
  const e=byId.get(eventId);
  events.push({id:eventId,state:e?{machine_time_hours:e.machine_time_hours,physical_deduction_hours:e.physical_deduction_hours??null,physical_counted_output:e.physical_counted_output,physical_total_output:e.physical_total_output,physical_ok_quantity:e.physical_ok_quantity,physical_ng_quantity:e.physical_ng_quantity,version:e.updated_at instanceof Date?e.updated_at.toISOString():String(e.updated_at)}:null});
 }
 return {group_request_id:id,worker_group:group?{group_version:Number(group.group_version),worker_total_hours:group.worker_total_hours??null,worker_deduction_hours:group.worker_deduction_hours??null}:null,events};
}
function comparable(value,key){
 if(Array.isArray(value))return value.map(item=>comparable(item));
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,comparable(value[k],k)]));
 return key!=='group_request_id'&&key!=='version'&&typeof value==='string'&&/^\d+(?:\.\d+)?$/.test(value)?Number(value):value;
}
function assertSharedAccountingUnchanged(target,current){
 // Historical snapshots may lack this extension. Do not overwrite or detach
 // known shared state on the basis of an incomplete historical snapshot.
 if(target===undefined&&current===undefined)return;
 if(JSON.stringify(comparable(target))!==JSON.stringify(comparable(current)))
  throw Object.assign(new Error('GC: phiên bản nhóm hoặc event khác snapshot; không khôi phục dữ liệu dùng chung từ báo cáo riêng'),{status:409,code:'GC_SHARED_ACCOUNTING_CONFLICT',isPublic:true});
}
// Group identity is an exact string, not a numeric quantity.
function preserveGroupIdentity(previous,incoming){
 const keys=['gc_group_request_id','gc_group_machine_count','gc_group_machine_index','gc_split_report'];
 const out={...incoming};
 for(const key of keys){
  if(Object.prototype.hasOwnProperty.call(previous,key))out[key]=previous[key];
  else delete out[key];
 }
 return out;
}

function isGcMachine(report){
 return Number(report?.process_id)===1&&String(report?.operation_mode??'').trim().toUpperCase()==='MACHINE';
}
const own=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
const normalizedScope=(key,value)=>key==='work_date'?(value instanceof Date?value.toISOString().slice(0,10):String(value??'').slice(0,10)):String(value??'').trim().toUpperCase();
function assertIndividualGcEdit(current,patch){
 if(!isGcMachine(current))return;
 const group=groupId(current);
 if(['worker_total_hours','worker_deduction_hours','physical_deduction_hours'].some(k=>own(patch,k)))
  throw Object.assign(new Error('GC: cần chỉnh sửa giờ công qua nhóm và giờ trừ máy qua event'),{status:409,code:'GC_SHARED_ACCOUNTING_EDIT_REQUIRED',isPublic:true});
 if(group&&['worker_id','process_id','work_date','shift','operation_mode'].some(k=>own(patch,k)&&normalizedScope(k,patch[k])!==normalizedScope(k,current[k])))
  throw Object.assign(new Error('GC: không đổi phạm vi nhóm qua báo cáo riêng'),{status:422,code:'GC_GROUP_SCOPE_INVALID',isPublic:true});
}
function assertGcRestoreIdentity(current,target){
 if(!isGcMachine(current)&&!isGcMachine(target))return;
 if(!parseGroupExtra(current?.extra_data).valid || !parseGroupExtra(target?.extra_data).valid)
  throw Object.assign(new Error('GC: không thể xác minh metadata nhóm trong snapshot'),{status:422,code:'GC_GROUP_METADATA_INVALID',isPublic:true});
 assertIndividualGcEdit(current,target);
 if(isGcMachine(current)!==isGcMachine(target)||groupId(current)!==groupId(target))
  throw Object.assign(new Error('GC: không thay đổi nhóm báo cáo qua khôi phục phiên bản riêng'),{status:409,code:'GC_SHARED_ACCOUNTING_CONFLICT',isPublic:true});
}
module.exports={isGcMachine,assertIndividualGcEdit,assertGcRestoreIdentity,groupId,loadGcAccounting,assertSharedAccountingUnchanged,preserveGroupIdentity};
