'use strict';
const {_electron}=require('@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {performance}=require('node:perf_hooks');
const root=path.resolve(__dirname,'../..');
const origin='https://127.0.0.1:5173';
async function walk(dir){let files=[];for(const e of await fs.readdir(dir,{withFileTypes:true}).catch(err=>{if(err.code==='ENOENT')return [];throw err;})){const p=path.join(dir,e.name);if(e.isDirectory())files.push(...await walk(p));else if(e.isFile()&&/\.xlsx$/i.test(e.name)&&!e.name.startsWith('~$'))files.push(p);}return files;}
async function main(){
 assert.equal(process.env.CI,'true');assert.equal(process.env.KTC_LOAD_CONFIRM,'ISOLATED_TEST_ONLY');
 const fixture=JSON.parse(await fs.readFile(process.env.KTC_SIM_FIXTURE,'utf8'));
 const result=[];const apps=[];
 const requiredRounds=Number(process.env.KTC_SIM_ROUNDS||1);assert.ok([1,3].includes(requiredRounds));
 const summary=()=>scenarios.flatMap(s=>levels.map(users=>{const rounds=result.filter(r=>r.users===users&&r.period===s.period&&r.date===s.date&&r.scope===s.scope);const valid=rounds.filter(r=>r.overlap&&r.clickSkewMs<=2000&&r.rows.length===users&&r.rows.every(v=>v.success));return {...s,users,requiredRounds,completedRounds:rounds.length,validRounds:valid.length,attempted:rounds.reduce((n,r)=>n+r.rows.length,0),successful:rounds.reduce((n,r)=>n+r.rows.filter(v=>v.success).length,0),maxMs:valid.length===requiredRounds?Math.max(...valid.map(r=>r.maxMs)):null,status:valid.length===requiredRounds?(requiredRounds===1?'SCREEN_PASS':'PASS'):rounds.length?'INCOMPLETE_OR_FAILED':'NOT_RUN'};}));
 assert.ok(Array.isArray(fixture.volumes)&&fixture.volumes.length>0);
 const volumes=fixture.volumes.filter(v=>Number.isSafeInteger(v.reportCount)&&v.reportCount>0).sort((a,b)=>a.reportCount-b.reportCount||a.code.localeCompare(b.code));
 assert.equal(volumes.length,fixture.volumes.length);
 const total=volumes.reduce((sum,v)=>sum+v.reportCount,0);
 const distinct=[...new Map(volumes.map(v=>[v.reportCount,v])).values()];
 const selectedVolumes=[...new Map([distinct[0],distinct[Math.floor(distinct.length/2)],distinct.at(-1)].map(v=>[v.code,v])).values()];
 const allScenarios=fixture.profile==='heavy-year'?[
 {scope:'ALL',period:'month',date:'2026-12-01',reportCount:fixture.months['2026-12'].reduce((sum,v)=>sum+v.reportCount,0),expectedFiles:11},
 {scope:'ALL',period:'year',date:'2026-12-01',reportCount:fixture.total,expectedFiles:132}
 ]:[...selectedVolumes.map(v=>({scope:v.code,period:'month',date:fixture.date,reportCount:v.reportCount,expectedFiles:1})),{scope:'ALL',period:'month',date:fixture.date,reportCount:total,expectedFiles:11}];
 const periodFilter=process.env.KTC_SIM_PERIOD||'all';assert.ok(['all','month','year'].includes(periodFilter));
 const scenarios=allScenarios.filter(s=>periodFilter==='all'||s.period===periodFilter);assert.ok(scenarios.length);
 console.log(JSON.stringify({kind:'workload-plan',scenarios}));
 const maxUsers=Number(process.env.KTC_SIM_MAX_USERS||2);assert.ok([1,2,5,10,20].includes(maxUsers));
 const levels=process.env.KTC_SIM_EXACT_USERS==='true'?[maxUsers]:[1,2,5,10,20].filter(n=>n<=maxUsers);
 const machine={platform:process.platform,logicalCpu:require('node:os').cpus().length,ramBytes:require('node:os').totalmem(),cpuModel:require('node:os').cpus()[0]?.model};
 try{
 for(const scenario of scenarios){
 for(const users of levels){
 for(let i=apps.length;i<users;i++){
  const home=await fs.mkdtemp(path.join(process.env.RUNNER_TEMP,'ktc-electron-'));
  const app=await _electron.launch({executablePath:require('../../desktop/node_modules/electron'),args:[path.join(root,'desktop'),'--no-sandbox','--disable-dev-shm-usage','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--ignore-certificate-errors-spki-list='+process.env.KTC_SIM_SPKI],env:{...process.env,HOME:home,XDG_CONFIG_HOME:path.join(home,'.config'),NODE_EXTRA_CA_CERTS:process.env.KTC_SIM_CERT},timeout:90000});
  apps.push({app,home});
  const page=await app.firstWindow({timeout:60000});
  // The real launcher navigates to its configured frontend asynchronously.
  // Wait for the actual login UI rather than racing it with page.goto().
  await page.waitForURL(url=>url.origin===origin,{timeout:60000});
  await page.getByPlaceholder('Nhập mã nhân viên').waitFor({state:'visible',timeout:60000});
  const account=fixture.admins[i];
  await page.getByPlaceholder('Nhập mã nhân viên').fill(account.username);
  await page.getByRole('button',{name:/Tiếp tục/}).click();
  await page.getByTestId('login-role-management').click();
  await page.locator('input[type=password]').fill(account.password);
  await page.getByRole('button',{name:/Đăng nhập|Tiếp tục|Vào/}).first().click();
  await page.waitForURL(/#\/admin(?:\/|$)/,{timeout:30000});
  await page.getByRole('button',{name:'Đã duyệt',exact:true}).first().click();
  await page.waitForURL(/#\/admin\/approved/,{timeout:30000});
  const button=page.getByTestId('approved-excel-update');
  await button.waitFor({state:'visible',timeout:30000});
  assert.equal(await page.evaluate(()=>Boolean(window.ktcDesktop?.isDesktop)),true);
  const exportRoot=await page.evaluate(()=>window.ktcDesktop.getExportRoot());
  assert.ok(path.resolve(exportRoot).startsWith(home+path.sep));
  apps[i].page=page;apps[i].exportRoot=exportRoot;
 }
 for(let round=1;round<=requiredRounds;round++){
  const {scope,period,date,reportCount,expectedFiles}=scenario;
  const selected=apps.slice(0,users);
  const os=require('node:os');
  const initialCpu=os.cpus().map(c=>({...c.times}));
  let previousCpu=initialCpu,hostCpuMaxPct=0,hostRamUsedMaxBytes=os.totalmem()-os.freemem(),resourceSamples=0;
  const sample=()=>{
   const now=os.cpus().map(c=>c.times);
   let total=0,idle=0;
   for(let i=0;i<now.length;i++)for(const key of Object.keys(now[i])){
    const delta=now[i][key]-previousCpu[i][key];total+=delta;if(key==='idle')idle+=delta;
   }
   previousCpu=now;
   if(total>0)hostCpuMaxPct=Math.max(hostCpuMaxPct,100*(total-idle)/total);
   hostRamUsedMaxBytes=Math.max(hostRamUsedMaxBytes,os.totalmem()-os.freemem());
   resourceSamples++;
  };

  for(const a of selected){
   await a.page.bringToFront();
   await a.page.locator(".approved-review-screen .pending-date-filter input[type='date']").fill(date);
   await a.page.getByRole('combobox',{name:'Kỳ xuất Excel'}).selectOption(period);
   if(period==='month')await a.page.getByRole('combobox',{name:'Công đoạn xuất Excel'}).selectOption(scope==='ALL'?'':scope);
   assert.equal((await walk(a.exportRoot)).length,0);
  }
  const sampler=setInterval(sample,100);
  let settled;
  try{settled=await Promise.allSettled(selected.map(async(a,index)=>{
   const button=a.page.getByTestId('approved-excel-update');
   await a.page.evaluate(()=>{
    const b=document.querySelector('[data-testid="approved-excel-update"]');
    const m={click:null,done:null,state:null,busy:null,maxFrameGapMs:0,maxLongTaskMs:0,longTaskCount:0,longTaskSupported:PerformanceObserver.supportedEntryTypes.includes('longtask')};
    window.__simMeasurement=m;
    let last=0;
    const tick=t=>{if(m.done!==null)return;if(m.click!==null){m.maxFrameGapMs=Math.max(m.maxFrameGapMs,t-last);last=t;}requestAnimationFrame(tick);};
    requestAnimationFrame(tick);
    const consume=entries=>{for(const e of entries)if(m.click&&e.startTime>=m.click.perf){m.maxLongTaskMs=Math.max(m.maxLongTaskMs,e.duration);m.longTaskCount++;}};
    let observer;if(m.longTaskSupported){observer=new PerformanceObserver(list=>consume(list.getEntries()));observer.observe({entryTypes:['longtask']});}
    b.addEventListener('click',()=>{m.click={epoch:Date.now(),perf:performance.now()};last=m.click.perf;},{capture:true,once:true});
    const mutation=new MutationObserver(()=>{
     if(!m.click)return;
     const state=b.dataset.exportState;
     if(state==='running'&&m.busy===null)m.busy=performance.now();
     if(!b.disabled&&['success','error'].includes(state)){
      mutation.disconnect();m.state=state;
      requestAnimationFrame(()=>requestAnimationFrame(()=>{m.done=performance.now();if(observer){consume(observer.takeRecords());observer.disconnect();}}));
     }
    });
    mutation.observe(b,{attributes:true,attributeFilter:['data-export-state','disabled','aria-busy']});
   });
   const start=performance.now();
   await button.click();
   try{
    await a.page.waitForFunction(()=>Number.isFinite(window.__simMeasurement?.done),{},{timeout:period==='year'?1800000:300000});
   }catch(error){
    const state=await a.page.evaluate(()=>({measurement:window.__simMeasurement,buttonState:document.querySelector('[data-testid="approved-excel-update"]')?.dataset.exportState,visibility:document.visibilityState})).catch(()=>null);
    console.log(JSON.stringify({kind:'export-timeout-diagnostic',station:index+1,period,date,state,filesSaved:(await walk(a.exportRoot)).length}));
    throw error;
   }
   const timing=await a.page.evaluate(()=>({...window.__simMeasurement,elapsed:window.__simMeasurement.done-window.__simMeasurement.click.perf}));
   assert.ok(timing.click&&Number.isFinite(timing.elapsed));
   const elapsedMs=timing.elapsed;
   assert.equal(await button.getAttribute('data-export-state'),'success');
   const files=await walk(a.exportRoot);assert.equal(files.length,expectedFiles);
   const ExcelJS=require('../../desktop/node_modules/exceljs');
   for(const f of files){const wb=new ExcelJS.Workbook();await wb.xlsx.readFile(f);assert.ok(wb.worksheets.length);await fs.unlink(f);}
   return {station:index+1,elapsedMs,clickEpochMs:timing.click.epoch,endEpochMs:timing.click.epoch+elapsedMs,firstBusyMs:timing.busy===null?null:timing.busy-timing.click.perf,maxFrameGapMs:timing.maxFrameGapMs,maxLongTaskMs:timing.longTaskSupported?timing.maxLongTaskMs:null,longTaskCount:timing.longTaskSupported?timing.longTaskCount:null,driverMs:performance.now()-start,files:files.length};
  }));}finally{clearInterval(sampler);sample();}
  const rows=settled.map(x=>x.status==='fulfilled'?{success:true,...x.value}:{success:false,error:x.reason?.name||'Error'});
  const overlap=rows.every(x=>x.success)&&Math.max(...rows.map(x=>x.clickEpochMs))<=Math.min(...rows.map(x=>x.endEpochMs));
  const record={users,scope,period,date,reportCount,expectedFiles,round,rows,overlap,resources:{kind:'shared-host-includes-verification',hostCpuMaxPct,hostRamUsedMaxBytes,resourceSamples,sampleIntervalMs:100},clickSkewMs:rows.every(x=>x.success)?Math.max(...rows.map(x=>x.clickEpochMs))-Math.min(...rows.map(x=>x.clickEpochMs)):null,maxMs:rows.every(x=>x.success)?Math.max(...rows.map(x=>x.elapsedMs)):null};
  result.push(record);console.log(JSON.stringify(record));
  if(rows.some(x=>!x.success)||!overlap||record.clickSkewMs>2000)throw Error('UI export trial failed or not concurrent');
 }
 }
 }
 }finally{
 await fs.writeFile(path.join(root,'validation-artifacts','simulated-electron.json'),JSON.stringify({kind:'linux-electron-source-ui-disposable-mysql',excludes:['Windows','NAS','production network','cell-level parity'],machine,maxUsers,requiredRounds,scenarios,summary:summary(),rounds:result},null,2));
 for(const {app} of apps)await app.close().catch(()=>{});
 }
}
main().catch(e=>{console.error(e.name+': '+String(e.message).slice(0,250));process.exitCode=1;});
