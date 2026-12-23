'use strict';
const {calculateMaiDoTarget,calculateMaiDoMonthlyScore,asNumber}=require('../../shared/productionMetricPrimitives.cjs');
const {normalizeDateKey}=require('../../shared/excelDateKey.cjs');

// Worker plan uses historical rate × net working hours × saved training.
// Physical gross machine capacity is a separate metric.
function buildMaiDoMonthlySummaries(rows){
 const groups=new Map();
 const seenReportIds=new Set();
 for(const row of rows||[]){
  const code=String(row.process_code||'').trim().toUpperCase();
  if(!['MAI','DO'].includes(code)||String(row.status||'').trim().toLowerCase()!=='approved')continue;
  const worker=Number(row.worker_id), month=normalizeDateKey(row.work_date).slice(0,7);
  if(!Number.isSafeInteger(worker)||worker<=0||!/^\d{4}-\d{2}$/.test(month))continue;
  const id=Number(row.id);
  if(Number.isSafeInteger(id)&&id>0){if(seenReportIds.has(id))continue;seenReportIds.add(id);}
  const key=JSON.stringify([worker,code,month]);
  if(!groups.has(key))groups.set(key,{worker_id:worker,worker_code:row.worker_code,process_code:code,year_month:month,rows:[]});
  const percent=asNumber(row.training_percent_snapshot);
  // Owner CAN F and EP G are productive hours; their workbook targets do not multiply training.
  const factor=percent!==null&&percent>=0&&percent<=100?percent/100:null;
  const machine=String(row.operation_mode||'').trim().toUpperCase()==='MACHINE';
  const output=asNumber(row.actual_output);
  const storedNet=asNumber(row.actual_time);
  const gross=asNumber(row.total_time), deduction=asNumber(row.deduction_time);
  // Legacy split reports stored zero parent actual_time; recover net only from saved time fields.
  const net=['MAI','DO'].includes(code)&&machine&&storedNet===0&&gross!==null&&deduction!==null&&gross>=deduction?gross-deduction:storedNet;
  const target=calculateMaiDoTarget({hours:net,hourlyStandard:asNumber(row.standard_output),factor,output});
  groups.get(key).rows.push({report:row,output,plannedOutput:target.plannedOutput,ok:row.tt_ok,ng:row.tt_ng,net,gross,deduction});
 }
 return [...groups.values()].map(({rows,...identity})=>{
  let score=calculateMaiDoMonthlyScore(rows);
  return {...identity,report_count:rows.length,actual_output:score.output,planned_output:score.plannedOutput,percent:score.achievement===null?null:score.achievement*100,score:score.score};
 });
}
module.exports={buildMaiDoMonthlySummaries};
