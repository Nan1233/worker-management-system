'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const ExcelJS=require('exceljs');
const {savedMapping,summarizeSaved}=require('../../../shared/xlbvSavedSummary.cjs');
async function main(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-xlbv-'));
 try {
  const dir=path.join(root,'fixtures');
  cp.execFileSync(process.execPath,[path.join(__dirname,'generate.cjs'),dir],{stdio:'inherit'});
  const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
  const x=manifest.cases.find(c=>c.code==='XLBV');
  assert.equal(x.row,3);
  const book=new ExcelJS.Workbook();await book.xlsx.readFile(path.join(dir,x.file));
  const sheet=book.getWorksheet(x.sheet);
  const p=sheet.getCell('P3').value;
  assert.equal(typeof p==='object'&&p!==null?p.result:p,0,'P3 must be numeric zero');
  console.log('PASS XLBV P3 numeric zero');
  const q=sheet.getCell('R3').value;
  assert.ok(q&&typeof q.formula==='string'&&q.formula.length>0,'R3 formula required');
  console.log('PASS XLBV R3 formula '+q.formula);
  assert.ok(q.result===null||q.result===undefined||q.result==='','R3 cached ratio must be blank, not numeric zero');
  const m={version:'xlbv-v1',classification:'DIRECT',maxReportHours:12,eligibleHours:0,workerHours:2,hourlyRate:80,trainingFactor:1,output:40,ok:40,ng:0};
  const report={actual_time:2,standard_output:80,actual_output:40,tt_ok:40,tt_ng:0,training_percent_snapshot:100,extra_data:{xlbv_mapping_v1:m}};
  const summary=summarizeSaved([report]);assert.equal(summary.E4,0);assert.equal(summary.G4,null);assert.equal(summary.H4,null);
  console.log('PASS XLBV zero denominator NULL (shared contract, not native Excel calculation)');
  delete m.maxReportHours;assert.equal(savedMapping(report),null);assert.equal(summarizeSaved([report]).unresolvedCount,1);
  assert.equal(summarizeSaved([report]).E4,null);
  console.log('PASS missing cap snapshot remains unavailable');
  delete report.extra_data;assert.equal(savedMapping(report),null);assert.equal(summarizeSaved([report]).G4,null);
  console.log('PASS historical missing mapping remains unavailable');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1});
