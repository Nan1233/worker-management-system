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
  const factor=percent!==null&&percent>=0&&percent<=100?percent/100:null;
  const machine=String(row.operation_mode||'').trim().toUpperCase()==='MACHINE'||Number((row.machinePerformance||row.machine_performance)?.machine_count||0)>0;
  const output=asNumber(row.actual_output);
  const storedNet=asNumber(row.actual_time);
  const gross=asNumber(row.total_time), deduction=asNumber(row.deduction_time);
  // Legacy split reports stored zero parent actual_time; recover net only from saved time fields.
  const net=['MAI','DO'].includes(code)&&machine&&storedNet===0&&gross!==null&&deduction!==null&&deduction>=0&&gross>=deduction?gross-deduction:storedNet;
  const target=calculateMaiDoTarget({hours:net,hourlyStandard:asNumber(row.standard_output),factor,output});
  groups.get(key).rows.push({report:row,output,plannedOutput:target.plannedOutput,ok:row.tt_ok,ng:row.tt_ng,net,gross,deduction});
 }
 return [...groups.values()].map(({rows,...identity})=>{
  const score=calculateMaiDoMonthlyScore(rows);
  const result={...identity,report_count:rows.length,actual_output:score.output,planned_output:score.plannedOutput,percent:score.achievement===null?null:score.achievement*100,score:score.score};
  const quantityTotal=key=>{
   const values=rows.map(row=>asNumber(row[key]));
   const total=values.reduce((a,b)=>a+b,0);
   return values.every(v=>v!==null&&v>=0)&&Number.isFinite(total)?total:null;
  };
   const hoursTotal=key=>{
    // Saved DECIMAL(12,4) hours: aggregate exact ten-thousandths before deriving productivity.
    const units=rows.map(row=>row[key]===null||!Number.isFinite(row[key])||row[key]<0?NaN:Math.round(row[key]*10000));
    if(!units.every(Number.isSafeInteger))return null;
    const total=units.reduce((sum,value)=>sum+value,0);
    return Number.isSafeInteger(total)?total/10000:null;
   };
   const ok=quantityTotal('ok'),ng=quantityTotal('ng'),net=hoursTotal('net');
   Object.assign(result,{tt_ok:ok,tt_ng:ng,actual_time:net,total_time:hoursTotal('gross'),deduction_time:hoursTotal('deduction'),ng_rate:score.output>0&&ng!==null?ng/score.output:null,output_per_hour:net>0&&score.output!==null?score.output/net:null});
  return result;
 });
}
module.exports={buildMaiDoMonthlySummaries};
