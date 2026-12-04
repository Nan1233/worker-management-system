'use strict';
// Run only on a dedicated Store TEST Windows workstation with a manually
// authenticated TEST session and explicit read-only approval. No DB writes.
const {chromium}=require('@playwright/test');
const fs=require('node:fs/promises');
const path=require('node:path');
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
async function main(){
 assert.equal(process.platform,'win32');
 assert.equal(process.env.KTC_FIELD_CONFIRM,'READ_ONLY_STORE_TEST_LOCAL_ONLY');
 const date=process.env.KTC_FIELD_DATE;assert.match(date,/^\d{4}-\d{2}-\d{2}$/);
 const scope=process.env.KTC_FIELD_SCOPE||'ALL';assert.ok(['ALL','MAI'].includes(scope));
 const station=process.env.KTC_FIELD_STATION;assert.match(station,/^[A-Za-z0-9_-]{1,40}$/);
 const startAt=Number(process.env.KTC_FIELD_START_EPOCH_MS);assert.ok(Number.isSafeInteger(startAt)&&startAt>Date.now()+5000&&startAt<Date.now()+300000);
 const manifestFile=process.env.KTC_FIELD_MAI_MANIFEST;
 let manifest=null,manifestHash=null;
 if(scope==='MAI')assert.ok(manifestFile,'Independent MAI manifest is required');
 if(manifestFile){
  const bytes=await fs.readFile(manifestFile);
  manifest=JSON.parse(bytes);
  assert.equal(manifest.yearMonth,date.slice(0,7));
  assert.equal(manifest.verifyMetrics,true,'Expected metrics are required for field reconciliation');
  assert.ok(Array.isArray(manifest.reports)&&manifest.reports.length>0,'Use representative approved reports');
  manifestHash=require('node:crypto').createHash('sha256').update(bytes).digest('hex');
 }
 const output=path.resolve('field-excel-'+station+'-'+startAt+'.json');
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
 const records=[];
 try{
 const pages=browser.contexts().flatMap(c=>c.pages()).filter(p=>p.url().startsWith('https://ktc-fe-test.nan978971.workers.dev/'));
 assert.equal(pages.length,1,'Expected exactly one TEST renderer');
 const page=pages[0];
 assert.match(new URL(page.url()).hash,/^#\/admin\/approved(?:\/|$)/);
 assert.equal(await page.evaluate(()=>Boolean(window.ktcDesktop?.isDesktop&&window.ktcDesktop?.syncProcessExcel)),true);
 // Fail closed: only the isolated Store TEST default export root is accepted.
 const root=await page.evaluate(()=>window.ktcDesktop.getExportRoot());
 assert.equal(path.resolve(root).toLowerCase(),path.resolve(require('node:os').homedir(),'Documents','KTC-Store-Test','Bao cao san xuat').toLowerCase());
 const folder=path.join(root,date.slice(0,4),date.slice(5,7));
 const button=page.getByTestId('approved-excel-update');
 await page.bringToFront();
 assert.equal(await page.evaluate(()=>document.visibilityState),'visible');
 await page.locator(".approved-review-screen .pending-date-filter input[type='date']").fill(date);
 await page.getByRole('combobox',{name:'Công đoạn xuất Excel'}).selectOption(scope==='ALL'?'':scope);
 await button.waitFor({state:'visible'});assert.equal(await button.isEnabled(),true);
 const before=await fs.readdir(folder).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
 assert.equal(before.filter(n=>/\.xlsx$/i.test(n)).length,0,'Use a fresh isolated month folder; never overwrite prior results');
 await page.evaluate(()=>{
  const b=document.querySelector('[data-testid="approved-excel-update"]');
  const stats={click:null,clickEpochMs:null,busy:null,done:null,state:null,maxFrameGapMs:0,maxLongTaskMs:0,longTaskCount:0,longTaskSupported:PerformanceObserver.supportedEntryTypes.includes('longtask'),visibilityLost:false};
  document.addEventListener('visibilitychange',()=>{if(stats.click!==null&&stats.done===null&&document.visibilityState!=='visible')stats.visibilityLost=true;});
  window.__ktcFieldMeasurement=stats;
  let last=performance.now(),active=true;
  const frame=t=>{if(!active)return;if(stats.click!==null)stats.maxFrameGapMs=Math.max(stats.maxFrameGapMs,t-last);last=t;requestAnimationFrame(frame);};
  requestAnimationFrame(frame);
  let observer;try{observer=new PerformanceObserver(list=>{for(const e of list.getEntries())if(stats.click!==null&&e.startTime>=stats.click){stats.longTaskCount++;stats.maxLongTaskMs=Math.max(stats.maxLongTaskMs,e.duration);}});observer.observe({entryTypes:['longtask']});}catch{}
  b.addEventListener('click',()=>{stats.click=performance.now();stats.clickEpochMs=Date.now();last=stats.click;},{capture:true,once:true});
  const mutation=new MutationObserver(()=>{if(stats.click===null)return;const state=b.getAttribute('data-export-state');if(state==='running'&&stats.busy===null)stats.busy=performance.now();if(state==='success'||state==='error'){stats.state=state;mutation.disconnect();requestAnimationFrame(()=>requestAnimationFrame(()=>{stats.done=performance.now();active=false;observer?.disconnect();}));}});
  mutation.observe(b,{attributes:true,attributeFilter:['data-export-state','aria-busy']});
 });
 assert.ok(Date.now()<startAt,'Missed scheduled start');
 await new Promise(resolve=>setTimeout(resolve,startAt-Date.now()));
 const actualStart=Date.now(),t=performance.now();
 await button.click({timeout:10000});
 await page.waitForFunction(()=>Number.isFinite(window.__ktcFieldMeasurement?.done),{},{timeout:180000});
 const ui=await page.evaluate(()=>window.__ktcFieldMeasurement);
 const elapsedMs=ui.done-ui.click;
 assert.ok(Number.isFinite(elapsedMs)&&elapsedMs>=0);
 const result={station,date,scope,startAt,actualStart,clickEpochMs:ui.clickEpochMs,endEpochMs:ui.clickEpochMs+elapsedMs,elapsedMs,driverElapsedMs:performance.now()-t,firstBusyMs:ui.busy===null?null:ui.busy-ui.click,maxFrameGapMs:ui.maxFrameGapMs,maxLongTaskMs:ui.longTaskSupported?ui.maxLongTaskMs:null,longTaskCount:ui.longTaskSupported?ui.longTaskCount:null,visibilityLost:ui.visibilityLost,state:ui.state,filesVerified:0,dataIntegrity:'not-verified',maiReportsVerified:0,manifestHash,success:false};
 records.push(result);
 assert.equal(ui.state,'success');
 assert.equal(ui.visibilityLost,false,'Renderer hidden during measurement');
 assert.ok(Math.abs(ui.clickEpochMs-startAt)<=2000,'Click missed concurrent start window');
 const names=(await fs.readdir(folder)).filter(n=>/\.xlsx$/i.test(n)&&!n.startsWith('~$'));
 assert.equal(names.length,scope==='ALL'?11:1);
 const ExcelJS=require('../../desktop/node_modules/exceljs');
 for(const name of names){const f=path.join(folder,name);const stat=await fs.stat(f);assert.ok(stat.size>0&&stat.mtimeMs>=actualStart-2000);const workbook=new ExcelJS.Workbook();await workbook.xlsx.readFile(f);assert.ok(workbook.worksheets.length>0);if(manifest&&/^05_MAI_/i.test(name)){const checked=require('../../desktop/scripts/verify-mai-field-export.cjs').verify(workbook,manifest);assert.equal(checked.metricsVerified,true);result.maiReportsVerified=checked.verifiedReports;result.dataIntegrity='mai-identity-and-metrics-verified';}result.filesVerified++;}
 if(manifest)assert.equal(result.dataIntegrity,'mai-identity-and-metrics-verified','MAI workbook not reconciled');
 // Archive verified workbooks outside the month directory for the next cold run.
 const archive=path.join(root,'field-validation',station+'-'+startAt);
 await fs.mkdir(path.dirname(archive),{recursive:true});
 await fs.mkdir(archive);
 for(const name of names)await fs.rename(path.join(folder,name),path.join(archive,name));
 result.success=true;
 }catch(e){if(!records.length)records.push({station,date,scope,startAt,success:false,state:'setup-or-ui-failed'});process.exitCode=1;console.error('Field test failed: '+String(e.name||'Error'));}
 finally{await fs.writeFile(output,JSON.stringify({kind:'real-electron-renderer-local-only',excludes:['NAS','non-MAI data reconciliation','individual deduction and NG columns','formula semantics'],records},null,2),{flag:'wx'});await browser.close();}
}
main().catch(e=>{console.error(e.name);process.exitCode=1;});
