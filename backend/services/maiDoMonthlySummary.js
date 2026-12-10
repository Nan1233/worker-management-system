'use strict';
const {calculateMaiDoTarget,calculateMaiDoMonthlyScore,asNumber}=require('../../shared/productionMetricPrimitives.cjs');
const {normalizeDateKey}=require('../../shared/excelDateKey.cjs');

// Worker plan uses historical rate × net working hours × saved training.
// Physical gross machine capacity is a separate metric.
function buildMonthlySummaries(rows,processes){
 const groups=new Map();
 const seenReportIds=new Set();
 for(const row of rows||[]){
  const code=String(row.process_code||'').trim().toUpperCase();
  if(!processes.includes(code)||String(row.status||'').trim().toLowerCase()!=='approved')continue;
  const worker=Number(row.worker_id), month=normalizeDateKey(row.work_date).slice(0,7);
  if(!Number.isSafeInteger(worker)||worker<=0||!/^\d{4}-\d{2}$/.test(month))continue;
  const id=Number(row.id);
  if(Number.isSafeInteger(id)&&id>0){if(seenReportIds.has(id))continue;seenReportIds.add(id);}
  const key=JSON.stringify([worker,code,month]);
  if(!groups.has(key))groups.set(key,{worker_id:worker,worker_code:row.worker_code,process_code:code,year_month:month,rows:[]});
  const percent=asNumber(row.training_percent_snapshot);
  // Owner CAN F and EP G are productive hours; their workbook targets do not multiply training.
  const factor=['CAN','EP'].includes(code)?1:percent!==null&&percent>=0&&percent<=100?percent/100:null;
  const machine=String(row.operation_mode||'').trim().toUpperCase()==='MACHINE';
  const output=asNumber(row.actual_output);
  const storedNet=asNumber(row.actual_time);
  const gross=asNumber(row.total_time), deduction=asNumber(row.deduction_time);
  // Legacy split reports stored zero parent actual_time; recover net only from saved time fields.
  const net=['MAI','DO'].includes(code)&&machine&&storedNet===0&&gross!==null&&deduction!==null&&gross>=deduction?gross-deduction:storedNet;
  const target=calculateMaiDoTarget({hours:net,hourlyStandard:asNumber(row.standard_output),factor,output});
  groups.get(key).rows.push({output,plannedOutput:target.plannedOutput});
 }
 return [...groups.values()].map(({rows,...identity})=>{
  const score=calculateMaiDoMonthlyScore(rows);
  if(identity.process_code==='CAN' && score.output!==null){
   score.output=rows.reduce((sum,row)=>sum+Math.round(row.output*100),0)/100;
   score.achievement=score.plannedOutput>0?score.output/score.plannedOutput:null;
  }
  return {...identity,report_count:rows.length,actual_output:score.output,planned_output:score.plannedOutput,percent:score.achievement===null?null:score.achievement*100,score:score.score};
 });
}
const buildMaiDoMonthlySummaries=rows=>buildMonthlySummaries(rows,['MAI','DO']);
const buildInspectionMonthlySummaries=rows=>buildMonthlySummaries(rows,['K1','K2']);
// Common-process summary exposes measured historical target and quantities. Score remains unverified for these processes.
const buildCommonProcessMonthlySummaries=rows=>buildMonthlySummaries(rows,['CAN','EP','XLBV','SX3']).map(({score,...row})=>({...row,score:null}));
module.exports={buildMaiDoMonthlySummaries,buildInspectionMonthlySummaries,buildCommonProcessMonthlySummaries};
