'use strict';
const {calculateMaiDoTarget,calculateMaiDoMonthlyScore,asNumber}=require('../../shared/productionMetricPrimitives.cjs');
const {normalizeDateKey}=require('../../shared/excelDateKey.cjs');

// Read-only approved-report aggregation. Keep the existing gross machine
// capacity basis used by Desktop; MD-01 productivity-hour semantics remain open.
function buildMaiDoMonthlySummaries(rows){
 const groups=new Map();
 for(const row of rows||[]){
  const code=String(row.process_code||'').trim().toUpperCase();
  if(!['MAI','DO'].includes(code)||String(row.status||'').trim().toLowerCase()!=='approved')continue;
  const worker=Number(row.worker_id), month=normalizeDateKey(row.work_date).slice(0,7);
  if(!Number.isSafeInteger(worker)||worker<=0||!/^\d{4}-\d{2}$/.test(month))continue;
  const key=JSON.stringify([worker,code,month]);
  if(!groups.has(key))groups.set(key,{worker_id:worker,worker_code:row.worker_code,process_code:code,year_month:month,rows:[]});
  const percent=asNumber(row.training_percent_snapshot);
  const factor=percent!==null&&percent>=0&&percent<=100?percent/100:null;
  const machine=String(row.operation_mode||'').trim().toUpperCase()==='MACHINE';
  const output=asNumber(row.actual_output);
  const target=calculateMaiDoTarget({hours:machine?1:asNumber(row.actual_time),hourlyStandard:asNumber(machine?row.physical_capacity:row.standard_output),factor,output});
  groups.get(key).rows.push({output,plannedOutput:target.plannedOutput});
 }
 return [...groups.values()].map(({rows,...identity})=>{
  const score=calculateMaiDoMonthlyScore(rows);
  return {...identity,report_count:rows.length,actual_output:score.output,planned_output:score.plannedOutput,percent:score.achievement===null?null:score.achievement*100,score:score.score};
 });
}
module.exports={buildMaiDoMonthlySummaries};
