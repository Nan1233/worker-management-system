'use strict';
const {performance}=require('node:perf_hooks');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const ExcelJS=require('exceljs');
const {buildWorkerSplit,PROCESS_CODES}=require('../electron/excelExportContractPatch.v6.cjs');
const date='2026-12-01';
function fixture(codes,total){
 const processes=Object.fromEntries(codes.map((code,i)=>[code,{processId:PROCESS_CODES.indexOf(code)+1,processCode:code,processName:code,physicalMachineEvents:[],deductionTypes:[],defectTypes:[],reports:Array.from({length:total==null?(code==='GC'?70:61):Math.floor(total/codes.length)+(i<total%codes.length?1:0)},(_,j)=>({id:(PROCESS_CODES.indexOf(code)+1)*100000+j+1,dataSource:'production_reports',isApprovedDatabaseRecord:true,status:'approved',process_code:code,work_date:'2026-12-'+String(j%28+1).padStart(2,'0'),entry_date:'2026-12-'+String(j%28+1).padStart(2,'0'),worker_code:String(100+j%30),full_name:'Synthetic worker '+j,shift:'A',operation_mode:'PRODUCT',operation_type:'CUT',machine_no:'1',product_name:'BENCH',total_time:8,actual_time:7.5,deduction_time:.5,tt_ok:700,tt_ng:0,actual_output:700,standard_output:100,training_percent_snapshot:100,deductions:[],defects:[],machineLines:[]}))}]));
 return {yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',partialProcessData:codes.length!==PROCESS_CODES.length,selectedProcessCodes:codes,processes};
}
async function trial(root,codes,iteration,total){
 const payload=fixture(codes,total);const before=process.memoryUsage();const start=performance.now();
 const built=await buildWorkerSplit({appPath:path.resolve(__dirname,'..'),date,payload});
 const buildMs=performance.now()-start;
 assert.equal(built.processes.length,codes.length);
 assert.equal(Boolean(built.summary),codes.length===PROCESS_CODES.length);
 const folder=path.join(root,String(iteration));await fs.mkdir(folder);
 const files=[...built.processes,...(built.summary?[built.summary]:[])];
 const writeStart=performance.now();
 for(const item of files){assert.ok(Buffer.isBuffer(item.buffer));assert.equal(path.basename(item.fileName),item.fileName);await fs.writeFile(path.join(folder,item.fileName),item.buffer,{flag:'wx'});}
 const writeMs=performance.now()-writeStart;
 const elapsedMs=performance.now()-start;
 for(const item of files){const b=await fs.readFile(path.join(folder,item.fileName));assert.ok(b.equals(item.buffer));const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(b);assert.ok(workbook.worksheets.length);}
 const after=process.memoryUsage();if(total!=null)assert.equal(Object.values(payload.processes).reduce((n,p)=>n+p.reports.length,0),total);return {rssBeforeBytes:before.rss,rssAfterBytes:after.rss,heapUsedAfterBytes:after.heapUsed,processes:codes.length,reports:Object.values(payload.processes).reduce((n,p)=>n+p.reports.length,0),files:files.length,buildMs:Math.round(buildMs),writeMs:Math.round(writeMs),elapsedMs:Math.round(elapsedMs),bytes:files.reduce((n,f)=>n+f.buffer.length,0)};
}
(async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-excel-bench-'));try{
 const results=[];for(let i=0;i<3;i++){results.push(await trial(root,['MAI'],'scoped-'+i));results.push(await trial(root,PROCESS_CODES,'full-'+i));}
 for(const total of [10000,25000,50000]){results.push(await trial(root,PROCESS_CODES,'large-'+total,total));}
 const output={kind:'synthetic-local-workbook-only',excludes:['HTTP','TiDB','NAS','Electron IPC'],results};console.log(JSON.stringify(output,null,2));await fs.writeFile(path.resolve(__dirname,'../benchmark-monthly-export.json'),JSON.stringify(output,null,2));
 }finally{await fs.rm(root,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
