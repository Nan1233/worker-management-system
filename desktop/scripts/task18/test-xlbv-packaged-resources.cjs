'use strict';
// GAP-03: exact frozen source; simulated unpacked Electron resources/app layout.
// No Electron launch, package build, network, database, or production input.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const target=path.resolve(process.argv[2]);
const frozen='9c8cfbda1cb98b3a1e3846cdb82d6822e8552411';
const git=(...a)=>cp.execFileSync('git',['-C',target,...a],{encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),frozen);
assert.equal(git('status','--porcelain'),'');
const pkg=JSON.parse(fs.readFileSync(path.join(target,'desktop/package.json'),'utf8'));
const required=['xlbvSavedSummary.cjs','xlbvMappingCandidate.cjs','xlbvWorkbookSheets.cjs','xlbvWorkbookArithmetic.cjs'];
assert.equal(pkg.build.asar,false);
assert.deepEqual(pkg.build.files,['electron/monthlyWorkbookLocal.cjs','electron/**/*','package.json','frontend/dist/**/*']);
const shared=pkg.build.extraResources.find(e=>e.from==='../shared'&&e.to==='shared');
assert.ok(shared);
for(const file of required)assert.ok(!shared.filter.includes(file),file+' unexpectedly configured');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-gap03-'));
function layout(name,add){
 const resources=path.join(root,name,'resources'),app=path.join(resources,'app');
 fs.mkdirSync(app,{recursive:true});
 fs.cpSync(path.join(target,'desktop/electron'),path.join(app,'electron'),{recursive:true});
 const config=structuredClone(pkg);
 if(add)config.build.extraResources.find(e=>e.from==='../shared'&&e.to==='shared').filter.push(...required);
 fs.writeFileSync(path.join(app,'package.json'),JSON.stringify(config));
 for(const entry of config.build.extraResources){
  const dest=path.join(resources,entry.to);
  fs.mkdirSync(dest,{recursive:true});
  for(const file of entry.filter){
   assert.equal(path.basename(file),file,'unsupported glob');
   fs.copyFileSync(path.resolve(target,'desktop',entry.from,file),path.join(dest,file));
  }
 }
 // Dependency lookup only; resource modules themselves must reside in staged layout.
 fs.symlinkSync(path.join(target,'desktop/node_modules'),path.join(app,'node_modules'),'junction');
 return resources;
}
const child=String.raw`
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const resources=process.argv[2],mode=process.argv[3];
process.resourcesPath=resources;
const app=path.join(resources,'app'),template=path.join(app,'electron/originalProcessExcelTemplate.cjs');
const shared=name=>path.join(resources,'shared',name);
const blank=v=>v===undefined||v===null||v==='';
async function main(){
 if(mode==='before'){
  assert.throws(()=>require(template),e=>{
   assert.equal(e.code,'MODULE_NOT_FOUND');
   assert.match(e.message,/xlbvSavedSummary\.cjs/);
   assert.equal(e.requireStack[0],template);
   console.log('GAP03_BEFORE_EXPECTED_MODULE_NOT_FOUND '+e.message.split('\n')[0]);return true;
  });
  return;
 }
 const renderer=require(template);
 const {buildProcessWorkbookLocal}=require(path.join(app,'electron/monthlyWorkbookLocal.cjs'));
 const {savedMapping,summarizeSaved}=require(shared('xlbvSavedSummary.cjs'));
 const {project}=require(shared('xlbvMappingCandidate.cjs'));
 const ExcelJS=require(path.join(app,'node_modules/exceljs'));
 for(const name of ['xlbvSavedSummary.cjs','xlbvMappingCandidate.cjs','xlbvWorkbookSheets.cjs','xlbvWorkbookArithmetic.cjs']){
  assert.ok(require.cache[shared(name)],'not loaded from simulated resources: '+name);
  console.log('GAP03_RESOURCE_LOADED '+name);
 }
 assert.equal(renderer.TEMPLATE_ROOT,path.join(resources,'templates'));
 const date='2026-12-14';
 const m={version:'xlbv-v1',classification:'DIRECT',maxReportHours:12,eligibleHours:0,workerHours:2,hourlyRate:80,trainingFactor:1,output:40,ok:40,ng:0};
 const report={id:18006,worker_id:6,worker_code:'OF6',full_name:'Synthetic XLBV',process_code:'XLBV',process_id:6,work_date:date,created_at:date+'T01:00:00Z',updated_at:date+'T02:00:00Z',shift:'A',status:'approved',dataSource:'production_reports',isApprovedDatabaseRecord:true,operation_mode:'MANUAL',operation_type:'CUT',machine_no:'OF-M',product_code:'OF-P',product_name:'OF-P',total_time:2,actual_time:2,deduction_time:0,standard_output:80,training_percent_snapshot:100,training_percent:100,actual_output:40,tt_ok:40,tt_ng:0,deductions:[],defects:[],note:'synthetic only',extra_data:{xlbv_mapping_v1:m}};
 assert.deepEqual(savedMapping(report),m);
 const p=project(m,{maxReportHours:12});assert.equal(p.plannedOutput,0);assert.equal(p.achievement,null);
 const s=summarizeSaved([report]);assert.equal(s.E4,0);assert.equal(s.G4,null);assert.equal(s.H4,null);
 const missingCap=structuredClone(report);delete missingCap.extra_data.xlbv_mapping_v1.maxReportHours;
 const historical=structuredClone(report);delete historical.extra_data;
 for(const x of [missingCap,historical]){
  assert.equal(savedMapping(x),null);const z=summarizeSaved([x]);assert.equal(z.E4,null);assert.equal(z.G4,null);assert.equal(z.H4,null);assert.equal(z.unresolvedCount,1);
 }
 const payload={yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{XLBV:{reports:[report]}}};
 let loaded;
 const built=await buildProcessWorkbookLocal({date,payload,processCode:'XLBV',onTemplateLoaded:x=>{loaded=x.templatePath;}});
 assert.equal(loaded,path.join(resources,'templates','Workbook1.xlsx'));
 const book=new ExcelJS.Workbook();await book.xlsx.load(built.buffer);
 const sheet=book.getWorksheet('XLBV'),meta=book.getWorksheet('_KTC_SYNC');
 assert.ok(sheet&&meta);assert.equal(meta.state,'veryHidden');assert.equal(meta.getCell('A3').value,18006);
 assert.equal(sheet.getCell('P3').result,0);assert.ok(sheet.getCell('P3').formula);
 assert.ok(sheet.getCell('R3').formula.includes('P3>0'));assert.ok(blank(sheet.getCell('R3').result));
 assert.equal(sheet.getCell('Q3').value,40);
 const summary=book.getWorksheet('TỔNG ĐIỂM');assert.ok(summary);assert.equal(summary.getCell('E4').result,0);assert.ok(blank(summary.getCell('G4').result));assert.ok(blank(summary.getCell('H4').result));
 console.log('GAP03_XLBV_RENDER_PASS plan=0 ratio=NULL score=NULL historical_mapping=UNAVAILABLE');
}
main().catch(e=>{console.error(e);process.exitCode=1});
`;
try{
 const script=path.join(root,'probe.cjs');fs.writeFileSync(script,child);
 for(const [name,add] of [['before',false],['after',true]]){
  const resources=layout(name,add);
  cp.execFileSync(process.execPath,[script,resources,name],{stdio:'inherit',env:{...process.env,NODE_PATH:''}});
 }
 assert.equal(git('status','--porcelain'),'');
 console.log('GAP03_SIMULATED_LAYOUT_PASS '+frozen);
}finally{fs.rmSync(root,{recursive:true,force:true});}
