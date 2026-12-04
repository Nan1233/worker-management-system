'use strict';
const fs=require('node:fs');
const {performance}=require('node:perf_hooks');
const {chromium}=require('../../frontend/node_modules/@playwright/test');
const origin=process.env.KTC_UI_LOCAL==='1'?'http://127.0.0.1:5173':'https://ktc-fe-test.nan978971.workers.dev';
const base=origin+'/#/login';
const code=String(process.env.KTC_E2E_WORKER_CODE||'').trim();
const runs=Number(process.env.KTC_UI_RUNS||3);
const limit=3000;
const rows=[];
const timings=[];
let browser;
const historyApi=r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/api/production-temp/my');
const profileApi=r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/api/workers/me');
async function paint(page){await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));}
async function good(r){if(r.status()!==200)throw Error('HTTP '+r.status());const b=await r.json();if(b.success===false)throw Error('Business response failed');}
async function measure(run,operation,fn){const start=performance.now();try{await fn();rows.push({run,operation,ms:Math.ceil(performance.now()-start),success:true});}catch(e){rows.push({run,operation,ms:Math.ceil(performance.now()-start),success:false,error:e.name==='TimeoutError'?'TIMEOUT':String(e.message).split('\n')[0].slice(0,140)});throw e;}}
async function main(){
 if(process.env.KTC_CONFIRM!=='AUTHORIZED_TEST_ONLY'||!code||!Number.isInteger(runs)||runs<1||runs>5)throw Error('Require authorized dedicated TEST worker code and 1..5 runs');
 browser=await chromium.launch({channel:'msedge',headless:true});
 for(let run=1;run<=runs;run++){
  const ctx=await browser.newContext({serviceWorkers:'block'});
  const page=await ctx.newPage();
  page.on('requestfinished',req=>{const url=new URL(req.url());if(url.pathname.endsWith('/api/auth/login')||url.pathname.endsWith('/api/workers/me')||url.pathname.endsWith('/api/production-temp/my')||['script','stylesheet'].includes(req.resourceType())){const t=req.timing();timings.push({run,path:url.pathname,type:req.resourceType(),start:t.startTime,ms:Math.round(t.responseEnd),waitMs:t.responseStart>=0&&t.requestStart>=0?Math.round(t.responseStart-t.requestStart):null});}});page.setDefaultTimeout(15000);page.setDefaultNavigationTimeout(15000);
  try{
   await measure(run,'open_login',async()=>{await page.goto(base,{waitUntil:'load'});await page.getByTestId('login-username').waitFor({state:'visible'});await paint(page);});
   await page.getByTestId('login-username').fill(code);
   await page.getByRole('button',{name:/Tiếp tục/}).click();
   await page.getByTestId('login-role-worker').waitFor();
   await measure(run,'login_to_loaded_home',async()=>{
    const p=page.waitForResponse(profileApi,{timeout:15000}),h=page.waitForResponse(historyApi,{timeout:15000});
    await Promise.all([page.getByTestId('login-role-worker').click(),p.then(good),h.then(good)]);
    await page.locator('.worker-home-identity').getByText(/^KTC-(?!--$).+/).waitFor({state:'visible'});
    await page.getByRole('button',{name:/Lịch sử báo cáo/}).waitFor({state:'visible'});await paint(page);
   });
   await measure(run,'history_click_to_table',async()=>{
    await Promise.all([page.waitForResponse(historyApi,{timeout:15000}).then(good),page.getByRole('button',{name:/Lịch sử báo cáo/}).click()]);
    await page.locator('.whc-table-wrap tbody tr').first().waitFor({state:'visible'});await paint(page);
   });
  }catch(e){console.log('Run '+run+' stopped at failed step');}
  finally{await ctx.close();}
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(async()=>{
 if(browser)await browser.close();
 const summary=['open_login','login_to_loaded_home','history_click_to_table'].map(operation=>{
 const samples=rows.filter(r=>r.operation===operation),ok=samples.filter(r=>r.success);
 const maxMs=samples.length?Math.max(...samples.map(r=>r.ms)):null;
 return {operation,expected:runs,samples:samples.length,successes:ok.length,failures:samples.length-ok.length,missing:runs-samples.length,maxMs,successfulMaxMs:ok.length?Math.max(...ok.map(r=>r.ms)):null,pass:ok.length===runs&&maxMs<=limit};});
 fs.writeFileSync('ktc-ui-result.json',JSON.stringify({target:origin,runs,maxBudgetMs:limit,summary,rows,timings,pass:summary.every(x=>x.pass)},null,2));
 console.table(summary);if(!summary.every(x=>x.pass))process.exitCode=1;
});
