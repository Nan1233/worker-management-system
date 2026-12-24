'use strict';
const {validate,project}=require('./xlbvMappingCandidate.cjs');
const {calculateMonthly}=require('./xlbvWorkbookArithmetic.cjs');
function savedMapping(report){
 try{
 const e=typeof report.extra_data==='string'?JSON.parse(report.extra_data):report.extra_data;
 const m=e?.xlbv_mapping_v1;
 if(!m||!validate(m,{maxReportHours:m.maxReportHours})||!Number.isFinite(m.maxReportHours))return null;
 const fields={workerHours:'actual_time',hourlyRate:'standard_output',output:'actual_output',ok:'tt_ok',ng:'tt_ng'};
 for(const [k,f] of Object.entries(fields)){const v=report[f];if(v==null){if(m[k]!==null)return null;}else if(String(v).trim()===''||Number(v)!==m[k])return null;}
 const t=report.training_percent_snapshot;
 // Decimal training snapshots and JSON factors can differ by binary floating-point noise.
 // Accept only representational noise, never a materially different approved snapshot.
 const snapshotFactor=Number(t)/100;
 if(t==null||String(t).trim()===''||!Number.isFinite(snapshotFactor)
   ||Math.abs(snapshotFactor-m.trainingFactor)>1e-12)return null;
 return m;
 }catch{return null;}
}
function summarizeSaved(rows){
 const hours={DIRECT:0,INDIRECT:0,OUTSIDE:0};
 const quantities=Object.fromEntries(Object.keys(hours).map(k=>[k,{output:0,ok:0,ng:0}]));
 let unresolvedCount=0;const direct=[];
 for(const report of rows){
 const m=savedMapping(report);if(!m){unresolvedCount++;continue;}
 hours[m.classification]+=m.workerHours;
 for(const key of ['output','ok','ng']){const q=quantities[m.classification];q[key]=q[key]===null||m[key]===null?null:q[key]+m[key];}
 if(m.classification==='DIRECT')direct.push({sheet:'tt',...project(m,{maxReportHours:m.maxReportHours}).cells});
 }
 const metrics=calculateMonthly(direct);
 // An unclassified report might belong to any class; verified subset totals
 // are not the complete month. Keep counts for diagnosis, not partial KPIs.
 if(unresolvedCount) for(const key of Object.keys(hours)){
   hours[key]=null;
   quantities[key]={output:null,ok:null,ng:null};
 }
 return {hours,quantities,unresolvedCount,directCount:direct.length,...metrics,...(unresolvedCount?{E4:null,F4:null,G4:null,H4:null}: {})};
}
module.exports={savedMapping,summarizeSaved};
