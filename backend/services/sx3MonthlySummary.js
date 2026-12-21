'use strict';
const {normalizeDateKey}=require('../../shared/excelDateKey.cjs');

// Scoped port of Integration maiDoMonthlySummary.js (SX3 only).
const number=value=>{
 if(typeof value!=='number'&&typeof value!=='string')return null;
 if(!String(value).trim())return null;
 const n=Number(value);return Number.isFinite(n)&&n>=0?n:null;
};
const quantity=value=>{
 if(!/^\d+(?:\.0+)?$/.test(String(value??'').trim()))return null;
 const n=number(value);return Number.isSafeInteger(n)?n:null;
};
const sum=values=>values.every(v=>v!==null)&&Number.isFinite(values.reduce((a,b)=>a+b,0))?values.reduce((a,b)=>a+b,0):null;
const quantities=values=>{const n=sum(values.map(quantity));return Number.isSafeInteger(n)?n:null;};
const hours=values=>{const units=values.map(v=>{const n=number(v);return n===null?null:Math.round(n*10000);});if(!units.every(Number.isSafeInteger))return null;const n=sum(units);return Number.isSafeInteger(n)?n/10000:null;};
function buildSx3MonthlySummaries(rows){
 const groups=new Map(),seen=new Set();
 for(const row of rows||[]){
  if(Number(row.process_id)!==9&&String(row.process_code??'').trim().toUpperCase()!=='SX3')continue;
  if(String(row.status??'').trim().toLowerCase()!=='approved')continue;
  const worker=Number(row.worker_id),month=normalizeDateKey(row.work_date).slice(0,7);
  if(!Number.isSafeInteger(worker)||worker<=0||!/^\d{4}-\d{2}$/.test(month))continue;
  const id=Number(row.id);if(Number.isSafeInteger(id)&&id>0){if(seen.has(id))continue;seen.add(id);}
  const key=JSON.stringify([worker,month]);
  if(!groups.has(key))groups.set(key,{worker_id:worker,worker_code:row.worker_code,process_code:'SX3',year_month:month,rows:[]});
  groups.get(key).rows.push(row);
 }
 return [...groups.values()].map(({rows,...identity})=>{
  const output=quantities(rows.map(r=>r.actual_output));
  const target=sum(rows.map(r=>{const h=number(r.actual_time),s=number(r.standard_output),p=number(r.training_percent_snapshot);return h===null||s===null||p===null||p>100?null:h*s*p/100;}));
  // Integration invalid-input contract: target unavailable if output is invalid.
  const plan=output===null?null:target;
  const net=hours(rows.map(r=>r.actual_time)),ng=quantities(rows.map(r=>r.tt_ng));
  return {...identity,report_count:rows.length,actual_output:output,planned_output:plan,percent:plan>0&&output!==null?output/plan*100:null,score:null,tt_ok:quantities(rows.map(r=>r.tt_ok)),tt_ng:ng,actual_time:net,total_time:hours(rows.map(r=>r.total_time)),deduction_time:hours(rows.map(r=>r.deduction_time)),ng_rate:output>0&&ng!==null?ng/output:null,output_per_hour:net>0&&output!==null?output/net:null};
 });
}
module.exports={buildSx3MonthlySummaries};
