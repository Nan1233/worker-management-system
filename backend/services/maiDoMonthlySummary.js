'use strict';
const { validateK2Hours } = require('../../shared/inspectionK2Workbook.cjs');
const {calculateMaiDoTarget,calculateMaiDoMonthlyScore,asNumber,validProcessQuantity,quantityUnits}=require('../../shared/productionMetricPrimitives.cjs');
const {summarizeSaved,savedMapping}=require('../../shared/xlbvSavedSummary.cjs');
const {normalizeDateKey}=require('../../shared/excelDateKey.cjs');

// Worker plan uses historical rate × net working hours × saved training.
// Physical gross machine capacity is a separate metric.
function buildMonthlySummaries(rows,processes){
 const groups=new Map();
 const seenReportIds=new Set();
 for(const row of rows||[]){
  const code=[8,60002].includes(Number(row.process_id))?'CAN':[7,60003].includes(Number(row.process_id))?'EP':[6,60004].includes(Number(row.process_id))?'XLBV':[9].includes(Number(row.process_id))?'SX3':String(row.process_code||'').trim().toUpperCase();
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
  const machine=String(row.operation_mode||'').trim().toUpperCase()==='MACHINE'||Number((row.machinePerformance||row.machine_performance)?.machine_count||0)>0;
  const output=['CAN','EP','XLBV','SX3'].includes(code) && !validProcessQuantity(row.actual_output,code) ? null : asNumber(row.actual_output);
  const invalidK2Hours=code==='K2'&&!validateK2Hours(row).valid;
  const storedNet=invalidK2Hours?null:asNumber(row.actual_time);
  const gross=invalidK2Hours?null:asNumber(row.total_time), deduction=invalidK2Hours?null:asNumber(row.deduction_time);
  // Legacy split reports stored zero parent actual_time; recover net only from saved time fields.
  const net=code==='DO'&&machine&&storedNet===0&&gross!==null&&deduction!==null&&deduction>=0&&gross>=deduction?gross-deduction:storedNet;
  const target=calculateMaiDoTarget({hours:net,hourlyStandard:asNumber(row.standard_output),factor,output});
  groups.get(key).rows.push({report:row,output,plannedOutput:target.plannedOutput,ok:row.tt_ok,ng:row.tt_ng,net,gross,deduction});
 }
 return [...groups.values()].map(({rows,...identity})=>{
  let score=calculateMaiDoMonthlyScore(rows);
  // K2 saved output remains independent of missing hours or plan.
  // Achievement and score still require complete numerator and denominator coverage.
  if(['MAI','K2'].includes(identity.process_code)&&score.output===null){
   const values=rows.map(row=>row.output);
   const total=values.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0)?values.reduce((sum,v)=>sum+v,0):null;
   score={...score,output:total!==null&&Number.isFinite(total)?total:null};
  }
  const unresolvedXlbv=identity.process_code==='XLBV'&&rows.some(row=>!savedMapping(row.report));
  // Owner v1: only explicit saved direct mappings contribute to H4.
  if(identity.process_code==='XLBV'){
   const units=rows.every(row=>validProcessQuantity(row.output,'XLBV'))?rows.reduce((sum,row)=>sum+quantityUnits(row.output,'XLBV'),0):NaN;
   const mapped=summarizeSaved(rows.map(row=>row.report));
   // Do not publish numeric worker quantity for a month containing an
   // unmapped historical XLBV report: the verified subset is not the full month.
   score={output:!unresolvedXlbv&&Number.isSafeInteger(units)?units:null,plannedOutput:mapped.E4,achievement:mapped.G4,score:mapped.H4};
  }
  if(identity.process_code==='SX3'){
   // Saved whole-piece output is independent of an unavailable target.
   const units=rows.every(row=>validProcessQuantity(row.output,'SX3'))?rows.reduce((sum,row)=>sum+quantityUnits(row.output,'SX3'),0):NaN;
   score={...score,output:Number.isSafeInteger(units)?units:null,score:null};
  }
  if(identity.process_code==='CAN' && score.output!==null){
   // CAN I/J aggregate: add exact hundredths of kg before deriving the
   // ratio AND score. Never round an invalid historical quantity into validity.
   const units=rows.every(row=>validProcessQuantity(row.output,'CAN'))
    ? rows.reduce((sum,row)=>sum+quantityUnits(row.output,'CAN'),0) : NaN;
   score=Number.isSafeInteger(units)
    ? calculateMaiDoMonthlyScore([{output:units/100,plannedOutput:score.plannedOutput}])
    : calculateMaiDoMonthlyScore([]);
  }
  const result={...identity,report_count:rows.length,actual_output:score.output,planned_output:score.plannedOutput,percent:score.achievement===null?null:score.achievement*100,score:score.score};
  // Manual common processes also expose saved quantity/time totals; no workbook score mapping is inferred.
  {
   const code=identity.process_code;
   const quantityTotal=key=>{
    // XLBV approved quantities require a valid saved mapping for every row.
    if(unresolvedXlbv)return null;
    if(!['CAN','EP','XLBV','SX3'].includes(code)){
     const values=rows.map(row=>asNumber(row[key]));
     return values.every(v=>v!==null&&v>=0)&&Number.isFinite(values.reduce((a,b)=>a+b,0))?values.reduce((a,b)=>a+b,0):null;
    }
    if(!rows.every(row=>validProcessQuantity(row[key],code)))return null;
    const units=rows.reduce((sum,row)=>sum+quantityUnits(row[key],code),0);
    return Number.isSafeInteger(units)?units/(code==='CAN'?100:1):null;
   };
   const hoursTotal=key=>{
    if(unresolvedXlbv)return null;
    // Saved DECIMAL(12,4) hours: aggregate exact ten-thousandths before deriving productivity.
    const units=rows.map(row=>row[key]===null||!Number.isFinite(row[key])||row[key]<0?NaN:Math.round(row[key]*10000));
    if(!units.every(Number.isSafeInteger))return null;
    const total=units.reduce((sum,value)=>sum+value,0);
    return Number.isSafeInteger(total)?total/10000:null;
   };
   const ok=quantityTotal('ok'),ng=quantityTotal('ng'),net=hoursTotal('net');
   Object.assign(result,{tt_ok:ok,tt_ng:ng,actual_time:net,total_time:hoursTotal('gross'),deduction_time:hoursTotal('deduction'),ng_rate:score.output>0&&ng!==null?(code==='CAN'?quantityUnits(ng,code)/quantityUnits(score.output,code):ng/score.output):null,output_per_hour:net>0&&score.output!==null?score.output/net:null});
  }
  return result;
 });
}
const buildMaiDoMonthlySummaries=rows=>buildMonthlySummaries(rows,['MAI','DO']);
const buildInspectionMonthlySummaries=rows=>buildMonthlySummaries(rows,['K1','K2']);
// Owner workbook dependency supplement: CAN N/O and EP E/F sum
// approved worker/month plan and output, and Q6/H6 use the same score tiers.
// Zero denominator remains unavailable (Excel would return #DIV/0!).
// XLBV uses approved saved mapping; SX3 scoring deferred by Owner.
const buildCommonProcessMonthlySummaries=rows=>buildMonthlySummaries(rows,['CAN','EP','XLBV']);
module.exports={buildMaiDoMonthlySummaries,buildInspectionMonthlySummaries,buildCommonProcessMonthlySummaries};
