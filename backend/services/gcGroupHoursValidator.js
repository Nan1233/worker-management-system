'use strict';
const {query}=require('../models/productionTempModelShared');
const {groupKey,netHours}=require('../models/gcAccountingModel');
const {DAILY_HOURS_LIMIT,exceedsDailyHoursLimit}=require('../utils/dailyHoursLimit');
// Caller holds the worker row lock for the entire validation/write transaction.
// EXISTS avoids multiplication by machine children or pending/approved copies.
async function validateGcGroupHours(connection,input){
 const [worker,key]=groupKey(input.workerId,input.requestId);
 const incoming=netHours(input.workerTotalHours,input.workerDeductionHours);
 const rows=await query(connection,`SELECT g.gc_group_request_id,g.shift,g.worker_total_hours,g.worker_deduction_hours
 FROM gc_worker_report_groups g
 WHERE g.worker_id=? AND g.process_id=1 AND g.work_date=? AND g.gc_group_request_id<>?
 AND (EXISTS (SELECT 1 FROM production_reports_temp p WHERE p.worker_id=g.worker_id AND p.process_id=1
 AND p.status IN ('pending','need_fix') AND BINARY JSON_UNQUOTE(JSON_EXTRACT(p.extra_data,'$.gc_group_request_id'))=g.gc_group_request_id)
 OR EXISTS (SELECT 1 FROM production_reports p WHERE p.worker_id=g.worker_id AND p.process_id=1
 AND p.status='approved' AND BINARY JSON_UNQUOTE(JSON_EXTRACT(p.extra_data,'$.gc_group_request_id'))=g.gc_group_request_id))
 ORDER BY g.gc_group_request_id FOR UPDATE`,[worker,input.workDate,key]);
 const otherRows=await query(connection,`SELECT shift,actual_time FROM production_reports p
 WHERE worker_id=? AND work_date=? AND process_id<>1 AND status='approved'
 AND NOT EXISTS (SELECT 1 FROM production_reports sc WHERE JSON_UNQUOTE(JSON_EXTRACT(sc.extra_data,'$.split_from_report_id'))=CAST(p.id AS CHAR))
 UNION ALL SELECT shift,actual_time FROM production_reports_temp
 WHERE worker_id=? AND work_date=? AND process_id<>1 AND status IN ('pending','need_fix')`,[worker,input.workDate,worker,input.workDate]);
 let knownDay=0,knownShift=0,unknownGroups=0;
 for(const row of otherRows){
  if(row.actual_time==null||!Number.isFinite(Number(row.actual_time))||Number(row.actual_time)<0){unknownGroups++;continue;}
  const net=Number(row.actual_time);knownDay+=net;
  if(row.shift===input.shift)knownShift+=net;
 }
 for(const row of rows){
  const net=netHours(row.worker_total_hours,row.worker_deduction_hours);
  if(net===null){unknownGroups++;continue;}
  knownDay+=net;
  if(row.shift===input.shift)knownShift+=net;
 }
 const projectedDay=knownDay+(incoming??0),projectedShift=knownShift+(incoming??0);
 if(exceedsDailyHoursLimit(projectedDay)||exceedsDailyHoursLimit(projectedShift))
  throw Object.assign(new Error('GC: tổng giờ công thực tế đã biết vượt 12 giờ'),{status:422,code:'GC_WORKER_HOURS_LIMIT_EXCEEDED',isPublic:true,details:{knownDay,knownShift,incoming,unknownGroups,limit:DAILY_HOURS_LIMIT}});
 // A known subtotal is not a complete total when any duration is unknown.
 return {knownDay,knownShift,incoming,unknownGroups,complete:unknownGroups===0&&incoming!==null,projectedDay:unknownGroups||incoming===null?null:projectedDay};
}
module.exports={validateGcGroupHours};
