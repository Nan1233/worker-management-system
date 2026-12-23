'use strict';
const {query}=require('../models/gcAccountingQuery');
const {groupKey,netHours}=require('../models/gcAccountingModel');
const {DAILY_HOURS_ENFORCEMENT_ENABLED,DAILY_HOURS_LIMIT,exceedsDailyHoursLimit}=require('../utils/dailyHoursLimit');
const {queryCountedDailyHoursSummary}=require('../utils/dailyCountedHours');
// Caller holds the worker row lock throughout validation and persistence.
// Reuse the same approved/pending group aggregation as the daily-hours endpoint;
// the full day includes all shifts and is at least as large as any single shift.
async function validateGcGroupHours(connection,input,{enforceDailyLimit=DAILY_HOURS_ENFORCEMENT_ENABLED}={}){
 const [worker,key]=groupKey(input.workerId,input.requestId);
 const incoming=netHours(input.workerTotalHours,input.workerDeductionHours);
 const summary=await queryCountedDailyHoursSummary((sql,params)=>query(connection,sql,params),{
  workerId:worker,workDate:input.workDate,excludeGcGroupRequestId:key
 });
 if(!summary)throw Object.assign(new Error('GC_GROUP_SCOPE_INVALID'),{status:422,code:'GC_GROUP_SCOPE_INVALID',isPublic:true});
 const {knownHours:knownDay,unknownGroups}=summary;
 const knownProjectedDay=knownDay+(incoming??0);
 const complete=summary.complete&&incoming!==null;
 if(enforceDailyLimit && exceedsDailyHoursLimit(knownProjectedDay))
  throw Object.assign(new Error('GC: tổng giờ công thực tế đã biết vượt 12 giờ'),{status:422,code:'GC_WORKER_HOURS_LIMIT_EXCEEDED',isPublic:true,details:{knownDay,incoming,unknownGroups,complete,limit:DAILY_HOURS_LIMIT}});
 return {knownDay,incoming,unknownGroups,complete,knownProjectedDay,projectedDay:complete?knownProjectedDay:null};
}
module.exports={validateGcGroupHours};
