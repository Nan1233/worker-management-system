'use strict';
// Sandbox-only hypothesis. Never derive these fields from legacy reports.
// No production caller or activation flag exists.
const {calculateRow,calculateMonthly}=require('./xlbvWorkbookArithmetic.cjs');
const VERSION='xlbv-hypothesis-v1';
const valid=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
function validate(row){
 if(!row||row.version!==VERSION)return false;
 if(!['DIRECT','INDIRECT','OUTSIDE'].includes(row.classification)||!valid(row.workerHours)||row.workerHours>12)return false;
 if(row.classification!=='DIRECT')return row.eligibleHours===null&&row.trainingFactor===null&&row.hourlyRate===null&&row.output===null;
 return valid(row.eligibleHours)&&row.eligibleHours<=row.workerHours&&valid(row.trainingFactor)&&row.trainingFactor<=1&&valid(row.hourlyRate)&&Number.isSafeInteger(row.output)&&row.output>=0;
}
function project(row){
 if(!validate(row))throw new RangeError('Invalid explicit XLBV candidate mapping');
 const direct=row.classification==='DIRECT';
 const cells=direct?{I:row.trainingFactor,K:row.workerHours,L:row.eligibleHours,rate:row.hourlyRate,P:row.output}:null;
 return {version:VERSION,classification:row.classification,workerHours:row.workerHours,cells,plannedOutput:cells?calculateRow(cells).O:null,achievement:cells?calculateRow(cells).Q:null};
}
function summarize(rows){
 if(!Array.isArray(rows)||!rows.length||!rows.every(validate))throw new RangeError('Explicit candidate rows required');
 const hours={DIRECT:0,INDIRECT:0,OUTSIDE:0};
 const direct=[];
 for(const row of rows){hours[row.classification]+=row.workerHours;if(row.classification==='DIRECT')direct.push({sheet:'tt',...project(row).cells});}
 return {hours,...calculateMonthly(direct)};
}
module.exports={VERSION,validate,project,summarize};
