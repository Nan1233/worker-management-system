'use strict';
const {groupKey,netHours,createWorkerGroup}=require('../models/gcAccountingModel');
// Explicit independent fields only: legacy parent zero and machine durations
// are not evidence of worker attendance. Missing data remains unknown.
function prepareGcWorkerGroup(data,requestId) {
 const workerTotalHours=data.worker_total_hours??null;
 const workerDeductionHours=data.worker_deduction_hours??null;
 groupKey(data.worker_id,requestId);
 netHours(workerTotalHours,workerDeductionHours);
 return {workerId:data.worker_id,requestId,processId:data.process_id,
   workDate:data.work_date instanceof Date?data.work_date.toISOString().slice(0,10):String(data.work_date),
   shift:String(data.shift??'').trim().toUpperCase(),workerTotalHours,workerDeductionHours};
}
function gcGroupMetadata(requestId,count,index=0) {
 return {gc_group_request_id:requestId,gc_group_machine_count:count,gc_group_machine_index:index,gc_split_report:count>1};
}
module.exports={prepareGcWorkerGroup,gcGroupMetadata,createWorkerGroup};
