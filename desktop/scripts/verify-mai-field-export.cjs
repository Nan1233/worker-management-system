'use strict';
// Offline independent approved-report manifest comparison. No network/DB writes.
// Manifest: {yearMonth, reports:[{id,worker_code,work_date,shift}]}.
// Use an independently captured, stable approved MAI dataset for the same month.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const ExcelJS=require('exceljs');
const METRIC_COLUMNS=Object.freeze({machine:'F',training:'I',workingHours:'J',actualHours:'K',deductionHours:'L',product:'AG',targetQuantity:'AH',output:'AI',achievement:'AJ',outputPerHour:'AL',ok:'AM',ng:'AN',ngRate:'AO'});
function readValue(cell){
 const v=cell.value;
 return v&&typeof v==='object'&&'formula' in v?v.result:v;
}
function verifyMetrics(row,metrics){
 assert.ok(metrics&&typeof metrics==='object','Independent expected metrics required');
 for(const [key,col] of Object.entries(METRIC_COLUMNS)){
  assert.ok(Object.hasOwn(metrics,key),'Missing independent expected metric: '+key);
  const expected=metrics[key],actual=readValue(row.getCell(col));
  if(key==='machine'||key==='product'){
   assert.equal(typeof expected,'string');assert.equal(String(actual??''),expected,'Mismatch '+key);
  }else{
   assert.ok(Number.isFinite(expected),'Invalid expected metric '+key);
   assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<=Math.max(1e-8,Math.abs(expected)*1e-9),'Mismatch '+key);
  }
 }
}
function verify(workbook,manifest){
 assert.match(manifest.yearMonth,/^\d{4}-\d{2}$/);
 assert.ok(Array.isArray(manifest.reports));
 const sync=workbook.getWorksheet('_KTC_SYNC');
 assert.ok(sync&&sync.state==='veryHidden','Missing sync metadata');
 const meta=JSON.parse(String(sync.getCell('A1').value));
 assert.equal(meta.processCode,'MAI');assert.equal(meta.yearMonth,manifest.yearMonth);
 const sheet=workbook.getWorksheet('Mài');assert.ok(sheet);assert.equal(meta.sheetName,sheet.name);
 const idCol=meta.columns.find(c=>c.key==='id')?.index;assert.ok(Number.isSafeInteger(idCol)&&idCol>0);
 const expected=new Map(),seen=new Set(),metadata=new Set();
 for(const r of manifest.reports){
  const id=Number(r.id);assert.ok(Number.isSafeInteger(id)&&id>0&&!expected.has(id));
  assert.ok(typeof r.worker_code==='string'&&r.worker_code.length&&typeof r.shift==='string');
  assert.match(r.work_date,/^\d{4}-\d{2}-\d{2}$/);assert.equal(r.work_date.slice(0,7),manifest.yearMonth);
  expected.set(id,r);
 }
 for(let n=3;n<=sync.rowCount;n++){
  const id=sync.getCell(n,1).value;if(id===null||id===undefined||id==='')continue;
  assert.ok(Number.isSafeInteger(id)&&expected.has(id)&&!metadata.has(id),'Unexpected or duplicate metadata ID');metadata.add(id);
 }
 for(let n=3;n<=sheet.rowCount;n++){
  const row=sheet.getRow(n),id=row.getCell(idCol).value;
  if(id===null||id===undefined||id===''){assert.notEqual(typeof row.getCell(1).value,'number','Data row missing report ID');continue;}
  assert.ok(Number.isSafeInteger(id)&&expected.has(id)&&!seen.has(id),'Unexpected or duplicate data ID');
  const r=expected.get(id);seen.add(id);
  if(manifest.verifyMetrics===true)verifyMetrics(row,r.metrics);
  assert.equal(String(row.getCell('C').value??''),r.worker_code,'Worker identity mismatch');
  assert.equal(String(row.getCell('E').value??''),r.shift,'Shift mismatch');
  const day=row.getCell('AK').value;assert.ok(day instanceof Date);assert.equal(day.toISOString().slice(0,10),r.work_date,'Work date mismatch');
 }
 assert.equal(seen.size,expected.size,'Missing approved report rows');
 assert.equal(metadata.size,expected.size,'Missing approved report metadata');
 return {success:true,processCode:'MAI',yearMonth:manifest.yearMonth,verifiedReports:seen.size,verifiedFields:['id','worker_code','work_date','shift'],metricsVerified:manifest.verifyMetrics===true,excludes:manifest.verifyMetrics===true?['individual deduction and NG columns','formula semantics','NAS']:['OK/NG','machine hours','deductions','formulas','NAS']};
}
async function main(){const [file,manifestFile]=process.argv.slice(2);assert.ok(file&&manifestFile);const workbook=new ExcelJS.Workbook();await workbook.xlsx.readFile(file);console.log(JSON.stringify(verify(workbook,JSON.parse(await fs.readFile(manifestFile,'utf8'))),null,2));}
if(require.main===module)main().catch(e=>{console.error(e.name+': MAI reconciliation failed');process.exitCode=1;});
module.exports={verify,verifyMetrics,METRIC_COLUMNS};
