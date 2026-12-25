'use strict';
const {groupKey,readWorkerGroup,updateWorkerGroupHours}=require('../models/gcAccountingModel');
// Group validation must observe the latest committed worker labor after acquiring the lock.
async function withGroupTransaction(db,_reportId,execute){
 const connection=await db.promise().getConnection();
 let began=false;
 try{
  if(connection.supportsBeginIsolation===true)await connection.beginTransaction({isolation:'READ COMMITTED'});
  else{await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await connection.beginTransaction();}
  began=true;
  const result=await execute(connection);
  await connection.commit();return result;
 }catch(error){
  if(began)try{await connection.rollback();}catch(rollbackError){error.rollbackFailed=true; if(typeof connection.destroy==='function')connection.destroy();}
  throw error;
 }finally{await connection.release();}
}
const {assertProcessScope}=require('./processAuthorizationService');
const {hasPermission}=require('./permissionService');
const fail=(status,code)=>Object.assign(new Error(code),{status,code,isPublic:true});
const day=v=>v instanceof Date?v.toISOString().slice(0,10):String(v).slice(0,10);
const state=g=>({worker_total_hours:g.worker_total_hours??null,worker_deduction_hours:g.worker_deduction_hours??null,group_version:Number(g.group_version)});
function createGroupEditService({db,AuditService,authorize=hasPermission,scope=assertProcessScope,transaction=withGroupTransaction}){
 async function access({actor,workerId,requestId,patch=null,req=null}){
  const key=groupKey(workerId,requestId);
  if(!['admin','manager','lead','admin_ops'].includes(String(actor?.role)))throw fail(403,'PERMISSION_DENIED');
  return transaction(db,0,async connection=>{
   await scope(actor,1,{executor:connection,action:'GC_GROUP_ACCOUNTING'});
   const permissionOptions={query:async(sql,args)=>(await connection.query(sql,args))[0]};
   // Match the existing pending edit order: report rows before worker admission.
   const predicate="worker_id=? AND process_id=1 AND BINARY JSON_UNQUOTE(JSON_EXTRACT(extra_data,'$.gc_group_request_id'))=?";
   const [pending]=await connection.query("SELECT id,status,work_date,shift,operation_mode FROM production_reports_temp WHERE "+predicate+" ORDER BY id FOR UPDATE",key);
   const [approved]=await connection.query("SELECT id,status,work_date,shift,operation_mode FROM production_reports WHERE "+predicate+" ORDER BY id FOR UPDATE",key);
   await connection.query('SELECT id FROM workers WHERE id=? FOR UPDATE',[Number(workerId)]);
   const livePending=pending.filter(r=>!['approved','deleted'].includes(r.status));
   const liveApproved=approved.filter(r=>r.status!=='deleted');
   if(!livePending.length&&!liveApproved.length)throw fail(404,'GC_GROUP_NOT_FOUND');
   if(livePending.length&&!(await authorize(actor,patch?'REPORT_PENDING_EDIT':'REPORT_PENDING_VIEW',permissionOptions)))throw fail(403,'PERMISSION_DENIED');
   if(liveApproved.length&&!(await authorize(actor,patch?'REPORT_APPROVED_EDIT':'REPORT_APPROVED_VIEW',permissionOptions)))throw fail(403,'PERMISSION_DENIED');
   if(patch&&livePending.some(r=>r.status!=='pending'))throw fail(409,'GC_GROUP_STATUS_CONFLICT');
   if(liveApproved.some(r=>r.status!=='approved'))throw fail(409,'GC_GROUP_STATUS_CONFLICT');
   const group=await readWorkerGroup(connection,workerId,requestId,{lock:true});
   if(!group||Number(group.process_id)!==1)throw fail(404,'GC_GROUP_NOT_FOUND');
   if([...livePending,...liveApproved].some(r=>day(r.work_date)!==day(group.work_date)||r.shift!==group.shift||r.operation_mode!=='MACHINE'))throw fail(409,'GC_GROUP_SCOPE_INVALID');
   const before=state(group);
   const affected={pending_ids:livePending.map(r=>r.id),approved_ids:liveApproved.map(r=>r.id)};
   const canEdit=(!livePending.length||!['admin_ops','lead'].includes(String(actor.role))&&livePending.every(r=>r.status==='pending')&&await authorize(actor,'REPORT_PENDING_EDIT',permissionOptions))&&(!liveApproved.length||await authorize(actor,'REPORT_APPROVED_EDIT',permissionOptions));
   if(!patch)return {...before,...affected,can_edit:canEdit};
   if(!canEdit)throw fail(403,'PERMISSION_DENIED');
   const allowed=['worker_total_hours','worker_deduction_hours','expected_group_version','reason'];
   if(typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(k=>!allowed.includes(k))||!['worker_total_hours','worker_deduction_hours'].some(k=>Object.hasOwn(patch,k)))throw fail(422,'GC_GROUP_PATCH_INVALID');
   const reason=typeof patch.reason==='string'?patch.reason.trim().slice(0,500):'';
   if(!reason)throw fail(422,'CHANGE_REASON_REQUIRED');
   const input={workerId,requestId,processId:1,workDate:day(group.work_date),shift:group.shift,expectedVersion:patch.expected_group_version,workerTotalHours:Object.hasOwn(patch,'worker_total_hours')?patch.worker_total_hours:before.worker_total_hours,workerDeductionHours:Object.hasOwn(patch,'worker_deduction_hours')?patch.worker_deduction_hours:before.worker_deduction_hours};
   await require('./gcGroupHoursValidator').validateGcGroupHours(connection,input);
   const after=await updateWorkerGroupHours(connection,input);
   // Invalidate every affected report's optimistic version without copying hours.
   for(const [table,rows] of [['production_reports_temp',livePending],['production_reports',liveApproved]]){
    if(rows.length)await connection.query('UPDATE '+table+' SET updated_at=GREATEST(NOW(),updated_at+INTERVAL 1 SECOND) WHERE id IN ('+rows.map(()=>'?').join(',')+')',rows.map(r=>r.id));
   }
   await AuditService.logActivity({userId:actor.id,action:'GC_GROUP_ACCOUNTING_UPDATED',entityType:'gc_worker_report_group',entityId:Number(workerId),description:reason,metadata:{gc_group_request_id:requestId,before,after,pending_ids:livePending.map(r=>r.id),approved_ids:liveApproved.map(r=>r.id)},req},connection);
   return {...after,...affected,can_edit:true};
  });
 }
 return {access};
}
module.exports={createGroupEditService};
