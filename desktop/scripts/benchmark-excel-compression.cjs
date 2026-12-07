'use strict';
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const path=require('node:path');
async function child(){
 const {fixture}=require('./benchmark-excel-engine.cjs');
 const {buildWorkerSplit,PROCESS_CODES}=require('../electron/excelExportContractPatch.v6.cjs');
 const ExcelJS=require('exceljs');
 const {createHash}=require('node:crypto');
 const n=Number(process.env.KTC_SUMMARY_ROWS||5000);
 assert.ok(Number.isInteger(n)&&n>0&&n<=5000);
 const payload={dataSource:'tidb.production_reports.approved',yearMonth:'2026-12',processes:{},formulaSettings:{},diagnostics:{}};
 for(const code of PROCESS_CODES){payload.processes[code]=fixture(code,n).processes[code];payload.diagnostics[code]={reports:n};}
 const start=performance.now();
 const built=await buildWorkerSplit({appPath:path.resolve(__dirname,'..'),date:'2026-12-01',payload});
 const ms=Math.round(performance.now()-start), peakRssBytes=process.resourceUsage().maxRSS*1024;
 assert.equal(built.processes.length,PROCESS_CODES.length);assert.ok(built.summary);
 const files=[];
 for(const f of [...built.processes,built.summary]){
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(f.buffer);
  const hash=createHash('sha256');
  const canonical=v=>{
   if(v instanceof Date)return v.toISOString();
   if(Array.isArray(v))return v.map(canonical);
   if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));
   return v;
  };
  const add=v=>hash.update(JSON.stringify(canonical(v))+'\n');
  for(const sh of wb.worksheets){
   add([sh.name,sh.rowCount,sh.columnCount,sh.views,sh.pageSetup,sh.model.merges]);
   for(let c=1;c<=sh.columnCount;c++)add(sh.getColumn(c).width);
   sh.eachRow({includeEmpty:true},(row,r)=>{
    add([r,row.height,row.hidden]);
    row.eachCell({includeEmpty:true},(cell,c)=>{
     let value=f===built.summary&&sh.name==='BÌA'&&r===13&&c>=6&&c<=10?'volatile':cell.value;
     if(sh.name==='_KTC_SYNC'&&cell.address==='A1'&&typeof value==='string'){
      const meta=JSON.parse(value);
      if(Object.hasOwn(meta,'generatedAt')){
       assert.ok(Number.isFinite(Date.parse(meta.generatedAt)));
       delete meta.generatedAt;
      }
      value=meta;
     }
     add([c,value,cell.numFmt,cell.font,cell.fill,cell.border,cell.alignment,cell.protection,cell.dataValidation]);
    });
   });
  }
  files.push({name:f.fileName,bytes:f.buffer.length,contentHash:hash.digest('hex')});
 }
 console.log(JSON.stringify({level:process.env.KTC_EXCEL_ZIP_LEVEL||'default',reports:n*PROCESS_CODES.length,ms,peakRssBytes,bytes:files.reduce((s,f)=>s+f.bytes,0),files}));
}
if(process.argv[2]==='child')child().catch(e=>{console.error(e);process.exitCode=1;});
else {
 const results=[];
 for(const level of ['default','default','1','3']){
  const env={...process.env};delete env.KTC_EXCEL_ZIP_LEVEL;
  if(level!=='default')env.KTC_EXCEL_ZIP_LEVEL=level;
  const proc=spawnSync(process.execPath,[__filename,'child'],{env,encoding:'utf8',timeout:300000});
  if(proc.error||proc.status!==0)throw Error(String(proc.error||proc.stderr||proc.status));
  const result=JSON.parse(proc.stdout.trim());
  if(results.length)assert.deepEqual(result.files.map(({name,contentHash})=>({name,contentHash})),results[0].files.map(({name,contentHash})=>({name,contentHash})), 'Workbook parity failed at level '+level);
  results.push(result);console.log(JSON.stringify({level,ms:result.ms,peakRssBytes:result.peakRssBytes,bytes:result.bytes,parity:true}));
 }
 console.log(JSON.stringify({success:true,reports:results[0].reports,results:results.map(({files,...r})=>r),note:'Independent generation processes; parity excludes volatile cover timestamp; no UI/API/NAS'},null,2));
}
