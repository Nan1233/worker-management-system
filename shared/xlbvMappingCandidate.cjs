'use strict';
// Owner-approved v1; the legacy hypothesis identifier is deliberately not accepted.
// Explicit fields only. No historical backfill or implicit classification.
const {calculateRow,calculateMonthly}=require('./xlbvWorkbookArithmetic.cjs');
const VERSION='xlbv-v1';
const DEFAULT_MAX_REPORT_HOURS=12;
const valid=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const qty=v=>Number.isSafeInteger(v)&&v>=0;
function validate(row,{maxReportHours=DEFAULT_MAX_REPORT_HOURS}={}){
 if(!row||row.version!==VERSION||!valid(maxReportHours)||maxReportHours===0)return false;
 if(!['DIRECT','INDIRECT','OUTSIDE'].includes(row.classification)||!valid(row.workerHours)||row.workerHours>maxReportHours)return false;
 if(!valid(row.trainingFactor)||row.trainingFactor>1)return false;
 if(!valid(row.eligibleHours)||row.eligibleHours>row.workerHours)return false;
 if(![row.output,row.ok,row.ng].every(v=>v===null||qty(v)))return false;
 if(row.output!==null&&row.ok!==null&&row.ng!==null&&row.output!==row.ok+row.ng)return false;
 if(row.classification!=='DIRECT')return row.eligibleHours===0&&(row.hourlyRate===null||valid(row.hourlyRate))&&typeof row.description==='string'&&row.description.trim().length>0;
 return valid(row.hourlyRate)&&qty(row.output)&&qty(row.ok)&&qty(row.ng);
}
function project(row,options){
 if(!validate(row,options))throw new RangeError('Invalid explicit XLBV v1 mapping');
 const cells=row.classification==='DIRECT'?{I:row.trainingFactor,K:row.workerHours,L:row.eligibleHours,rate:row.hourlyRate,P:row.output}:null;
 const metrics=cells?calculateRow(cells):{O:null,Q:null};
 return {version:VERSION,classification:row.classification,workerHours:row.workerHours,eligibleHours:row.eligibleHours,trainingFactor:row.trainingFactor,output:row.output,ok:row.ok,ng:row.ng,description:row.description??null,cells,plannedOutput:metrics.O,achievement:metrics.Q};
}
function summarize(rows,options){
 if(!Array.isArray(rows)||!rows.length||!rows.every(row=>validate(row,options)))throw new RangeError('Explicit XLBV v1 rows required');
 const hours={DIRECT:0,INDIRECT:0,OUTSIDE:0};
 const quantities=Object.fromEntries(Object.keys(hours).map(k=>[k,{output:0,ok:0,ng:0}]));
 const direct=[];
 for(const row of rows){
  hours[row.classification]+=row.workerHours;
  for(const key of ['output','ok','ng']){const q=quantities[row.classification];q[key]=q[key]===null||row[key]===null?null:q[key]+row[key];}
  if(row.classification==='DIRECT')direct.push({sheet:'tt',...project(row,options).cells});
 }
 return {hours,quantities,...calculateMonthly(direct)};
}
module.exports={VERSION,DEFAULT_MAX_REPORT_HOURS,validate,project,summarize};
