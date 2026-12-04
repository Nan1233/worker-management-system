'use strict';
// Isolated real HTTP + actual Desktop workbook builder; not Electron UI or NAS.
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {performance}=require('node:perf_hooks');
const assert=require('node:assert/strict');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
async function task({base,date,token,scope,folder}){
 const start=performance.now();
 const query=new URLSearchParams({date,...(scope==='ALL'?{}:{process_codes:scope})});
 const response=await fetch(base+'/api/reports/export-excel/company-data?'+query,{headers:{authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(30000)});
 if(!response.ok)throw Error('HTTP '+response.status);
 const {success,data}=await response.json();
 assert.equal(success,true);assert.equal(data.yearMonth,date.slice(0,7));
 const {buildWorkerSplit,PROCESS_CODES}=require('../electron/excelExportContractPatch.v6.cjs');
 const codes=scope==='ALL'?PROCESS_CODES:[scope];
 assert.deepEqual(Object.keys(data.processes).sort(),[...codes].sort());
 assert.equal(data.partialProcessData,scope!=='ALL');
 const reports=Object.values(data.processes).reduce((n,p)=>n+p.reports.length,0);
 assert.ok(reports>0,'Empty fixture');
 const httpMs=performance.now()-start;
 const built=await buildWorkerSplit({appPath:path.resolve(__dirname,'..'),date,payload:data});
 const buildMs=performance.now()-start-httpMs;
 assert.equal(built.processes.length,codes.length);assert.equal(Boolean(built.summary),scope==='ALL');
 await fs.mkdir(folder);
 const files=[...built.processes,...(built.summary?[built.summary]:[])];
 for(const f of files){assert.equal(path.basename(f.fileName),f.fileName);await fs.writeFile(path.join(folder,f.fileName),f.buffer,{flag:'wx'});}
 const elapsedMs=performance.now()-start;
 const ExcelJS=require('exceljs');
 for(const f of files){const b=await fs.readFile(path.join(folder,f.fileName));assert.ok(b.equals(f.buffer));const w=new ExcelJS.Workbook();await w.xlsx.load(b);assert.ok(w.worksheets.length);}
 return {reports,files:files.length,httpMs,buildMs,writeMs:elapsedMs-httpMs-buildMs,elapsedMs,verified:true};
}
function launch(data){return new Promise(resolve=>{
 const start=performance.now();const w=new Worker(__filename,{workerData:data,resourceLimits:{maxOldGenerationSizeMb:512}});
 let done=false;const finish=v=>{if(done)return;done=true;clearTimeout(timer);resolve(v);};
 const timer=setTimeout(()=>{finish({error:'worker timeout',elapsedMs:performance.now()-start});void w.terminate();},180000);
 w.once('message',finish);w.once('error',e=>finish({error:e.message,elapsedMs:performance.now()-start}));w.once('exit',code=>finish({error:'worker exited '+code,elapsedMs:performance.now()-start}));
});}
async function main(){
 if(process.env.KTC_LOAD_CONFIRM!=='ISOLATED_TEST_ONLY')throw Error('Isolated fixture confirmation required');
 const base=new URL(process.env.KTC_LOAD_ORIGIN||'http://127.0.0.1:19080');
 assert.equal(base.origin,'http://127.0.0.1:19080');assert.equal(base.href,base.origin+'/');
 const date=process.env.KTC_EXCEL_TEST_DATE;assert.match(date,/^\d{4}-\d{2}-\d{2}$/);
 const tokens=JSON.parse(await fs.readFile(process.env.KTC_EXCEL_ADMIN_TOKEN_FILE,'utf8'));
 const levels=String(process.env.KTC_EXCEL_CONCURRENCY||'1,2,5').split(',').map(Number);
 assert.ok(levels.length>0&&levels.every(n=>[1,2,5,10,20].includes(n))&&new Set(levels).size===levels.length,'Invalid concurrency levels');
 const maxUsers=Math.max(...levels);
 assert.ok(Array.isArray(tokens)&&tokens.length>=maxUsers,'Insufficient independent test accounts');
 const ids=new Set();for(const token of tokens.slice(0,maxUsers)){const p=JSON.parse(Buffer.from(token.split('.')[1],'base64url'));assert.equal(p.role,'admin');assert.ok(Number.isSafeInteger(Number(p.id))&&Number(p.id)>0&&p.exp*1000>Date.now());ids.add(Number(p.id));}assert.equal(ids.size,maxUsers);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-concurrent-'));
 const results=[];const output=process.env.KTC_EXCEL_RESULTS||'concurrent-excel.json';
 try{
 for(const n of levels)for(const scope of ['MAI','ALL']){
 const records=await Promise.all(tokens.slice(0,n).map((token,i)=>launch({base:base.origin,date,token,scope,folder:path.join(root,n+'-'+scope+'-'+i)})));
 const times=records.filter(x=>x.verified).map(x=>x.elapsedMs).sort((a,b)=>a-b);
 const row={users:n,scope,success:times.length,errors:n-times.length,meanMs:times.length?Math.round(times.reduce((a,b)=>a+b,0)/times.length):null,p95Ms:times.length?Math.round(times[Math.ceil(times.length*.95)-1]):null,maxMs:times.length?Math.round(times.at(-1)):null,records};results.push(row);console.log(JSON.stringify(row));
 await fs.writeFile(output,JSON.stringify({kind:'isolated-http-mysql-desktop-builder-local-write',excludes:['Electron UI/IPC','TiDB','NAS','independent physical PCs'],results},null,2));
 if(row.errors){process.exitCode=1;return;}
 }
 }finally{await fs.rm(root,{recursive:true,force:true});}
}
if(isMainThread)main().catch(e=>{console.error(e.message);process.exitCode=1;});else task(workerData).then(v=>parentPort.postMessage(v),e=>parentPort.postMessage({error:e.message}));
