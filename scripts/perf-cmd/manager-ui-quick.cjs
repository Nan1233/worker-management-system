'use strict';
const fs=require('node:fs');
const {performance}=require('node:perf_hooks');
const {chromium}=require('../../frontend/node_modules/@playwright/test');
const origin='https://ktc-fe-test.nan978971.workers.dev';
const apiOrigin='https://ktc-be-test.nan978971.workers.dev';
const runs=Number(process.env.KTC_UI_RUNS||3);
const code=process.env.KTC_E2E_MANAGER_USERNAME;
const password=process.env.KTC_E2E_MANAGER_PASSWORD;
const rows=[],requests=[];
let browser,blocker=null;
async function paint(page){await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));}
async function readyTable(page,selector){await page.waitForFunction(sel=>{const t=document.querySelector(sel);return !!t&&!!t.querySelector('tbody tr')&&!/Đang tải|Không thể cập nhật|Thử tải lại/i.test(t.innerText)&&!t.querySelector('.management-error');},selector,{timeout:15000});await paint(page);}
async function measure(run,operation,fn){const t=performance.now();try{const details=await fn();rows.push({run,operation,ms:Math.ceil(performance.now()-t),success:true,...details});}catch(e){rows.push({run,operation,ms:Math.ceil(performance.now()-t),success:false,error:e.name==='TimeoutError'?'TIMEOUT':String(e.message).split('\n')[0].slice(0,120)});throw e;}}
async function main(){
 if(process.env.KTC_CONFIRM!=='AUTHORIZED_TEST_ONLY'||!code||!password||!Number.isInteger(runs)||runs<1||runs>5)throw Error('Require dedicated TEST manager credentials and 1..5 runs');
 browser=await chromium.launch({channel:'msedge',headless:true});
 for(let run=1;run<=runs;run++){
 const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:900}});
 const page=await ctx.newPage();page.setDefaultTimeout(15000);page.setDefaultNavigationTimeout(15000);
 // This read-only scenario permits authentication, but blocks report writes.
 await ctx.route('**/api/**',route=>{const req=route.request(),u=new URL(req.url());return u.origin===apiOrigin&&(['GET','OPTIONS','HEAD'].includes(req.method())||(req.method()==='POST'&&['/api/auth/login','/api/auth/refresh','/api/auth/logout'].includes(u.pathname)))?route.continue():route.abort('blockedbyclient');});
 let operation='startup';
 const requestOperations=new WeakMap();
 page.on('request',req=>requestOperations.set(req,operation));
 page.on('requestfinished',async req=>{const u=new URL(req.url());if(u.origin!==apiOrigin)return;const t=req.timing(),res=await req.response();requests.push({run,operation:requestOperations.get(req)||operation,path:u.pathname,method:req.method(),status:res?.status(),ms:Math.round(t.responseEnd)});});
 page.on('requestfailed',req=>{const u=new URL(req.url());if(u.origin===apiOrigin)requests.push({run,operation:requestOperations.get(req)||operation,path:u.pathname,method:req.method(),error:req.failure()?.errorText});});
 try{
 await page.goto(origin+'/#/login',{waitUntil:'load'});
 await page.getByTestId('login-username').fill(code);
 await page.getByRole('button',{name:/Tiếp tục/}).click();
 await page.getByTestId('login-role-management').click();
 await page.getByTestId('login-password').fill(password);
 operation='manager_login_dashboard';
 await measure(run,operation,async()=>{await page.getByTestId('login-submit').click();await page.waitForURL(/#\/manager(?:\/)?$/);await page.locator('.manager-dashboard:not(.dashboard-loading)').getByRole('heading',{name:/Chào bạn/}).waitFor();await paint(page);});
 for(const [name,menu,selector,warning,expectedRoute] of [
 ['manager_pending','Chờ duyệt','.pending-reference-table:has(caption.pending-table-caption)',true,'/manager/reports'],
 ['manager_approved','Đã duyệt','.pending-reference-table:has(caption.approved-table-caption)',true,'/manager/approved'],
 ['manager_all_reports','Tất cả báo cáo','.manager-excel-scroll table',false,'/manager/report-management'],
 ['manager_workers','Nhân sự','.personnel-directory-card .personnel-table',false,'/manager/workers']]){
 operation=name;
 try{
 const started=performance.now();
 await measure(run,name,async()=>{await page.locator('.management-nav-group').getByRole('button',{name:menu,exact:true}).first().click();await page.waitForURL(u=>u.hash==='#'+expectedRoute);await readyTable(page,selector);const table=page.locator(selector).first();return {visibleRows:await table.locator('tbody tr').count(),empty:/Không có/i.test(await table.locator('tbody').innerText())};});
 if(warning&&await page.locator(selector).first().getAttribute('data-machine-context')!==null){
 operation=name+'_full_warnings';try{await page.waitForFunction(sel=>['ready','error'].includes(document.querySelector(sel)?.getAttribute('data-machine-context')),selector,{timeout:15000});if(await page.locator(selector).first().getAttribute('data-machine-context')!=='ready')throw Error('Warning data failed');await paint(page);rows.push({run,operation,ms:Math.ceil(performance.now()-started),success:true});}catch(e){rows.push({run,operation,ms:Math.ceil(performance.now()-started),success:false,error:e.name==='TimeoutError'?'TIMEOUT':'Warning data failed'});}
 }
 }catch(e){console.log(name+' failed; continuing');}
 }
 }catch(e){console.log('Manager login/setup failed');}
 finally{await ctx.close();}
 }
}
main().catch(e=>{blocker=e.message;process.exitCode=1;}).finally(async()=>{
 if(browser)await browser.close();
 const names=['manager_login_dashboard','manager_pending','manager_approved','manager_all_reports','manager_workers'];
 for(const n of ['manager_pending_full_warnings','manager_approved_full_warnings'])if(rows.some(r=>r.operation===n))names.push(n);
 const summary=names.map(operation=>{const a=rows.filter(r=>r.operation===operation),ok=a.filter(r=>r.success),maxMs=a.length?Math.max(...a.map(r=>r.ms)):null;return {operation,expected:runs,samples:a.length,successes:ok.length,failures:a.length-ok.length,maxMs,pass:ok.length===runs&&maxMs<=3000};});
 fs.writeFileSync('ktc-manager-ui-result.json',JSON.stringify({origin,blocker,summary,rows,requests,pass:!blocker&&summary.every(x=>x.pass)},null,2));
 console.table(summary);console.table(requests.filter(r=>r.error||r.ms>=1000||r.status>=400).slice(0,30));if(blocker)console.error(blocker);if(!summary.every(x=>x.pass))process.exitCode=1;
});
