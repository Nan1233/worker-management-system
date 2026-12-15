'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const ExcelJS=require('exceljs');
const JSZip=require('jszip');
const {SaxesParser}=require('saxes');
const {savedMapping,summarizeSaved}=require('../../../shared/xlbvSavedSummary.cjs');
function xmlNodes(xml,tag){
 const nodes=[];const parser=new SaxesParser({xmlns:false});let current=null,depth=0;
 parser.on('opentag',n=>{if(current){depth++;if(depth===1)current.children.push({name:n.name,text:''});}else if(n.name===tag){current={attrs:n.attributes,children:[]};depth=0;}});
 parser.on('text',t=>{if(current&&depth===1)current.children[current.children.length-1].text+=t;});
 parser.on('closetag',()=>{if(current){if(depth===0){nodes.push(current);current=null;}else depth--;}});
 parser.write(xml).close();return nodes;
}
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
  const plan=sheet.getCell('P3');
  console.log('P3 diagnostic value='+JSON.stringify(plan.value)+' result='+String(plan.result)+' formula='+plan.formula);
  assert.ok(plan.formula,'P3 formula required');
  // ExcelJS formula value copy may omit falsy cached values. Read the dedicated
  // result accessor and independently verify the persisted numeric XML cache.
  assert.equal(plan.result,0,'P3 must be numeric zero');
  const zip=await JSZip.loadAsync(fs.readFileSync(path.join(dir,x.file)));
  const wb=xmlNodes(await zip.file('xl/workbook.xml').async('string'),'sheet').find(n=>n.attrs.name===x.sheet);
  assert.ok(wb,'workbook XML sheet missing');
  const rel=xmlNodes(await zip.file('xl/_rels/workbook.xml.rels').async('string'),'Relationship').find(n=>n.attrs.Id===wb.attrs['r:id']);
  assert.ok(rel&&!rel.attrs.TargetMode,'worksheet relationship missing or external');
  const target=rel.attrs.Target.startsWith('/')?rel.attrs.Target.slice(1):path.posix.normalize('xl/'+rel.attrs.Target);
  const cells=xmlNodes(await zip.file(target).async('string'),'c');
  const pc=cells.find(n=>n.attrs.r==='P3'),rc=cells.find(n=>n.attrs.r==='R3');
  assert.ok(pc&&(!pc.attrs.t||pc.attrs.t==='n'),'P3 XML must be numeric');
  assert.equal(pc.children.find(n=>n.name==='v')?.text,'0','P3 serialized cache must contain numeric zero');
  assert.ok(pc.children.find(n=>n.name==='f')?.text,'P3 serialized formula missing');
  console.log('PASS XLBV P3 numeric zero');
  const ratio=sheet.getCell('R3');
  assert.ok(ratio.formula&&ratio.formula.includes('P3>0'),'R3 guarded formula required');
  assert.equal(rc?.children.find(n=>n.name==='f')?.text,ratio.formula,'R3 persisted formula mismatch');
  const rv=rc.children.find(n=>n.name==='v');
  assert.ok(!rv||rv.text==='','R3 XML cache must not contain numeric zero');
  assert.ok(ratio.result===null||ratio.result===undefined||ratio.result==='','R3 cached ratio must be blank, not numeric zero');
  console.log('PASS XLBV R3 formula '+ratio.formula+' cache='+String(ratio.result));
  const m={version:'xlbv-v1',classification:'DIRECT',maxReportHours:12,eligibleHours:0,workerHours:2,hourlyRate:80,trainingFactor:1,output:40,ok:40,ng:0};
  const report={actual_time:2,standard_output:80,actual_output:40,tt_ok:40,tt_ng:0,training_percent_snapshot:100,extra_data:{xlbv_mapping_v1:m}};
  assert.deepEqual(savedMapping(report),m);
  assert.deepEqual(savedMapping({...report,extra_data:JSON.stringify(report.extra_data)}),m);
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
