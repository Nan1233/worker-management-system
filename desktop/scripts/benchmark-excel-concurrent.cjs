'use strict';
const {fork}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const fs=require('node:fs/promises');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const os=require('node:os');
const {fixture}=require('./benchmark-excel-engine.cjs');
const {buildWorkerSplit,PROCESS_CODES}=require('../electron/excelExportContractPatch.v6.cjs');
const ExcelJS=require('exceljs');
const root=path.resolve(__dirname,'../../validation-artifacts');
async function worker({rows,period,startAt,dir}){
 const months=period==='year'?Array.from({length:12},(_,i)=>i+1):[12];
 await new Promise(r=>setTimeout(r,Math.max(0,startAt-Date.now())));
 const started=Date.now(),t=performance.now();let total=0,files=0;const manifest=[],stageTotals={};
 for(const month of months){
  const ym='2026-'+String(month).padStart(2,'0'),n=period==='year'&&month<=6&&rows===5000?4000:rows;
  const processes={};
  for(const code of PROCESS_CODES){
   const data=fixture(code,n).processes[code];
   for(const report of data.reports){report.work_date=ym+'-'+String((Number(report.work_date.slice(-2))-1)%new Date(2026,month,0).getDate()+1).padStart(2,'0');report.entry_date=report.work_date;report.submitted_at=report.work_date+' 08:00:00';}
   processes[code]=data;
  }
  const built=await buildWorkerSplit({appPath:path.resolve(__dirname,'..'),date:ym+'-01',payload:{dataSource:'tidb.production_reports.approved',yearMonth:ym,processes,formulaSettings:{},diagnostics:Object.fromEntries(PROCESS_CODES.map(code=>[code,{reports:n}]))},onStageTiming:d=>{const key=d.processCode+':'+d.stage;stageTotals[key]=(stageTotals[key]||0)+d.elapsedMs;}});
  assert.equal(built.processes.length,PROCESS_CODES.length);assert.ok(built.summary);
  const monthDir=path.join(dir,ym);await fs.mkdir(monthDir,{recursive:true});
  const seen=new Set();
  for(const f of [...built.processes,built.summary]){
   assert.ok(f.buffer.length>0);assert.equal(path.basename(f.fileName),f.fileName);assert.ok(!seen.has(f.fileName));seen.add(f.fileName);
   if(f!==built.summary){assert.equal(f.reportCount,n);total+=f.reportCount;}
   const dest=path.join(monthDir,f.fileName);await fs.writeFile(dest,f.buffer,{flag:'wx'});
   const sha256=createHash('sha256').update(f.buffer).digest('hex');
   manifest.push({file:dest,sha256});files++;
  }
 }
 const elapsedMs=Math.round(performance.now()-t),finished=Date.now();
 // Verification is separately measured after every user's export finishes.
 return {started,finished,elapsedMs,total,files,manifest,stageTotals,peakRssBytes:process.resourceUsage().maxRSS*1024};
}
if(process.argv[2]==='worker'){
 process.once('message',async msg=>{
  try{const result=await worker(msg);process.send({type:'exported',result},err=>{if(err)process.exitCode=1;process.disconnect();});}
  catch(e){process.send({type:'failed',error:String(e.stack||e)});process.exitCode=1;}
 });
 process.send({type:'ready'});
}else{
 async function main(){
  const levels=(process.env.KTC_MULTI_USERS||'1,2,5,10,20').split(',').map(Number);
  const rows=Number(process.env.KTC_MULTI_ROWS||1000),period=process.env.KTC_MULTI_PERIOD||'month';
  assert.ok(levels.every(n=>[1,2,5,10,20].includes(n)));assert.ok([100,500,1000,4000,5000].includes(rows));assert.ok(['month','year'].includes(period));
  await fs.mkdir(root,{recursive:true});const dir=await fs.mkdtemp(path.join(root,'multi-excel-'));
  const results=[];const output=path.join(dir,'results.json');let failed=false;
  for(const users of levels){
   const children=[];const ready=[],done=[];const startDir=path.join(dir,String(users)+'users');await fs.mkdir(startDir);
   let minFree=os.freemem(),lowSamples=0,abortPressure;const pressure=new Promise((_,reject)=>{abortPressure=reject;});pressure.catch(()=>{});
   const sampler=setInterval(()=>{const free=os.freemem();minFree=Math.min(minFree,free);lowSamples=free<128*1024*1024?lowSamples+1:0;if(lowSamples>=10)abortPressure(Error('HOST_MEMORY_PRESSURE: below 128 MiB for 5 seconds'));},500);
   try{
    for(let i=0;i<users;i++){
     const child=fork(__filename,['worker'],{stdio:['ignore','inherit','inherit','ipc']});children.push(child);
     ready.push(new Promise((resolve,reject)=>{child.on('message',m=>{if(m.type==='ready')resolve();});child.once('error',reject);child.once('exit',c=>reject(Error('worker exited '+c)));}));
     const task=new Promise((resolve,reject)=>{child.on('message',m=>{if(m.type==='exported')resolve(m.result);if(m.type==='failed')reject(Error(m.error));});child.once('error',reject);child.once('exit',c=>reject(Error('worker exited '+c)));});task.catch(()=>{});done.push(task);
    }
    const deadline=(p,ms)=>{let timer;return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),ms);})]).finally(()=>clearTimeout(timer));};
    await deadline(Promise.all(ready),60000);
    const startAt=Date.now()+1500;
    children.forEach((c,i)=>c.send({rows,period,startAt,dir:path.join(startDir,String(i+1))}));
    const data=await deadline(Promise.race([Promise.all(done),pressure]),period==='year'?1800000:300000);
    // Release completed child heaps before reading workbooks for verification.
    await Promise.all(children.map(c=>new Promise(resolve=>{if(c.exitCode!==null||c.signalCode!==null)return resolve();c.once('exit',resolve);c.kill();})));
    const skew=Math.max(...data.map(x=>x.started))-Math.min(...data.map(x=>x.started));
    assert.ok(skew<=2000,'start skew exceeds 2 seconds');assert.ok(Math.max(...data.map(x=>x.started))<Math.min(...data.map(x=>x.finished)),'exports did not overlap');
    const expectedReports=PROCESS_CODES.length*(period==='year'?(rows===5000?54000:12*rows):rows);
    const expectedFiles=(PROCESS_CODES.length+1)*(period==='year'?12:1);
    const t=performance.now();
    for(const d of data){assert.equal(d.total,expectedReports);assert.equal(d.files,expectedFiles);
     for(const f of d.manifest){const buf=await fs.readFile(f.file);assert.equal(createHash('sha256').update(buf).digest('hex'),f.sha256);const wb=new ExcelJS.Workbook();await wb.xlsx.load(buf);assert.ok(wb.worksheets.length);}
    }
    const maxMs=Math.max(...data.map(x=>x.elapsedMs));const targetMs=(period==='year'?{1:300000,2:420000,5:600000,10:900000,20:1200000}:{1:30000,2:45000,5:60000,10:90000,20:120000})[users];
    results.push({users,success:true,targetMs,performancePass:maxMs<=targetMs,maxMs,startSkewMs:skew,verifyMs:Math.round(performance.now()-t),minSystemFreeBytes:minFree,usersDetail:data.map(({manifest,...d})=>d)});
   }catch(e){failed=true;results.push({users,success:false,error:String(e.message),minSystemFreeBytes:minFree});}
   finally{clearInterval(sampler);await Promise.all(children.map(c=>new Promise(resolve=>{if(c.exitCode!==null||c.signalCode!==null)return resolve();c.once('exit',resolve);c.kill();})));}
   console.log(JSON.stringify(results.at(-1)));
   await fs.writeFile(output,JSON.stringify({kind:'concurrent-synthetic-engine-and-local-write-not-e2e',period,rows,results},null,2));
   if(failed)break;
  }
  console.log('Results: '+output);if(failed)process.exitCode=1;
 }
 main().catch(e=>{console.error(e);process.exitCode=1;});
}
