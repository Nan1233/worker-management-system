import { test, expect, type Page } from '@playwright/test';
import { ACCOUNTS, API, currentUiToken, hashPath, loginManagement, loginWorker, phoneContext, route } from './helpers';
import { mysql, validateTarget, verifyIdentity } from './task17-parity-harness';

function diagnostics(page:Page){
 const errors:string[]=[],expectedFailures=new Set<string>(), forbiddenMasterRequests:string[]=[];
 page.on('response',r=>{const u=new URL(r.url());const parts=u.pathname.split('/');const master=parts[1]==='api'&&((parts.length===3&&['machines','product-standards'].includes(parts[2]))||(parts.length===5&&parts[2]==='processes'&&Number.isInteger(Number(parts[3]))&&['defects','deductions'].includes(parts[4])));if(r.status()===403&&master)forbiddenMasterRequests.push(u.pathname+u.search);});
 page.on('pageerror',e=>errors.push('pageerror: '+e.message));
 page.on('console',m=>{if(m.type()==='error'){
  const url=m.location().url||'';
  // Chromium logs resource failures separately; only a deliberately exercised
  // exact URL/status is excluded, never arbitrary application console errors.
  if([...expectedFailures].some(key=>{const [path,status]=key.split('|');return url.includes(path)&&m.text().includes('status of '+status);}))return;
  errors.push('console: '+m.text()+' '+url);
 }});
 return {errors,expectedFailures,forbiddenMasterRequests};
}
async function layout(page:Page,name:string){
 await expect(page.locator('body')).toBeVisible();
 const box=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,height:innerHeight}));
 expect(box.scroll,name+' document overflow').toBeLessThanOrEqual(box.width+1);
 await page.screenshot({path:test.info().outputPath(name+'.png'),fullPage:true,animations:'disabled'});
}
test('E2E03 protected routes and real API role/process/owner scope',async({browser,request})=>{
 test.setTimeout(120000);
 const target=validateTarget(process.env);expect(target.database).toBe('ktc_it_e2e02');
 const db=await mysql.createConnection(target);await verifyIdentity(db,target.database);
 const actors=[{role:'admin',account:ACCOUNTS.admin},{role:'manager',account:ACCOUNTS.manager},{role:'lead',account:ACCOUNTS.lead},{role:'worker',account:ACCOUNTS.worker}] as const;
 try{
  const [rows]=await db.query("SELECT id,process_id,product_name FROM production_reports WHERE product_name IN ('UI-VALID','UI-EP') ORDER BY id");
  const x=rows.find((r:any)=>r.product_name==='UI-VALID'),ep=rows.find((r:any)=>r.product_name==='UI-EP');expect(x).toBeTruthy();expect(ep).toBeTruthy();
  const anon=await browser.newContext();try{const p=await anon.newPage();for(const role of actors){await p.goto(route('/'+role.role));await expect.poll(()=>hashPath(p)).toBe('/login');}expect((await request.get(API+'/api/production/'+x.id)).status()).toBe(401);}finally{await anon.close();}
  for(const actor of actors){
   const c=actor.role==='worker'?await phoneContext(browser):await browser.newContext({viewport:{width:1440,height:900}});
   try{
    const p=await c.newPage(),diag=diagnostics(p);
    if(actor.role==='worker')await loginWorker(p);else await loginManagement(p,actor.account,new RegExp('^/'+actor.role));
    const headers={Authorization:'Bearer '+await currentUiToken(p)};
    const get=(path:string)=>request.get(API+path,{headers});
    for(const other of actors.filter(a=>a.role!==actor.role)){
     await p.goto(route('/'+other.role+(other.role==='worker'?'/history':'/reports')));
     await expect.poll(()=>hashPath(p)).toBe('/'+actor.role);
    }
    if(actor.role==='worker'){
     await p.goto(route('/worker/process/select'));await expect(p.getByRole('heading',{name:'Chọn công đoạn sản xuất'})).toBeVisible();
     await expect(p.locator('.worker-process-card')).toHaveCount(1);
     await expect(p.locator('.worker-process-card')).toContainText('XLBV');
     await layout(p,'worker-assigned-processes');
     await p.goto(route('/worker/process/ep'));await expect.poll(()=>hashPath(p)).not.toBe('/worker/process/ep');
     expect((await get('/api/production-temp/pending')).status()).toBe(403);
     for(const report of [x,ep])expect((await get('/api/production/'+report.id)).status()).toBe(403);
     const denied=await request.post(API+'/api/production-temp',{headers,data:{process_id:7,work_date:new Date(Date.now()+7*3600000).toISOString().slice(0,10),shift:'A',operation_mode:'MACHINE',product_name:'E2ELIFEEP',total_time:2,actual_time:2,standard_output:100,actual_output:1,tt_ok:1,tt_ng:0}});
     expect(denied.status(),await denied.text()).toBe(403);
    }else{
     expect((await get('/api/production/'+x.id)).status()).toBe(200);
     expect((await get('/api/production/'+ep.id)).status()).toBe(actor.role==='admin'?200:403);
     const date=new Date(Date.now()+7*3600000).toISOString().slice(0,10);
     const list=await get('/api/production?date_from='+date+'&date_to='+date+'&page=1&page_size=100&include_meta=1');
     expect(list.status(),await list.text()).toBe(200);
     const data=await list.json();const records=Array.isArray(data)?data:data.data;expect(Array.isArray(records)).toBe(true);
     expect(records.some((r:any)=>Number(r.id)===Number(x.id))).toBe(true);
     expect(records.some((r:any)=>Number(r.id)===Number(ep.id))).toBe(actor.role==='admin');
     if(actor.role!=='admin'){
      diag.expectedFailures.add('/api/production/'+ep.id+'|403');
      const denied=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/production/'+ep.id);
      await p.goto(route('/'+actor.role+'/report/'+ep.id+'?source=approved'));
      expect((await denied).status()).toBe(403);
      await expect(p.locator('body')).not.toContainText('UI-EP');
     }
     await p.goto(route('/'+actor.role+'/reports'));
     await expect(p.locator('main').first()).toBeVisible();
     await expect(p.getByText(/Không có báo cáo chờ duyệt|Không có báo cáo|Đang tải báo cáo/).first()).toBeVisible();
     await layout(p,actor.role+'-reports');
    }
    expect(diag.forbiddenMasterRequests).toEqual([]);
    expect(diag.errors).toEqual([]);
    console.log('TASK17_E2E03_ROLE_SCOPE_PASS '+actor.role);
   }finally{await c.close();}
  }
 }finally{await db.end();}
});

test('E2E03 manager pending loading error retry and genuine empty state',async({browser})=>{
 const c=await browser.newContext({viewport:{width:1440,height:900}});try{
  const p=await c.newPage(),diag=diagnostics(p);await loginManagement(p,ACCOUNTS.manager,/^\/manager/);
  let release!:()=>void,entered!:()=>void;const gate=new Promise<void>(r=>release=r),started=new Promise<void>(r=>entered=r);
  let recover=false;
  diag.expectedFailures.add('/api/production-temp/pending|503');
  await p.route(u=>u.pathname==='/api/production-temp/pending',async r=>{if(recover)return r.continue();entered();await gate;await r.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Synthetic temporary failure'})});});
  await p.goto(route('/manager/reports'));await started;
  await expect(p.getByText('Đang tải báo cáo...', {exact:true})).toBeVisible();await expect(p.getByRole('button',{name:'Đang tải...',exact:true})).toBeDisabled();await layout(p,'manager-loading');
  release();const retry=p.getByRole('button',{name:'Thử tải lại',exact:true});await expect(retry).toBeVisible();await layout(p,'manager-error');
  recover=true;const response=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/production-temp/pending'&&r.status()===200);await retry.click();expect((await response).status()).toBe(200);
  await expect(p.getByText('Không có báo cáo chờ duyệt.',{exact:true})).toBeVisible();await expect(p.getByRole('button',{name:'Làm mới danh sách',exact:true})).toBeEnabled();
  await layout(p,'manager-empty-recovered');
  expect(diag.errors).toEqual([]);console.log('TASK17_E2E03_MANAGER_STATES_PASS');
 }finally{await c.close();}
});

test('E2E03 shared draft isolation across real logins and process switches',async({browser})=>{
 test.setTimeout(120000);
 const c=await phoneContext(browser);try{
  const p=await c.newPage(),diag=diagnostics(p);
  const open=async(slug:string)=>{await p.goto(route('/worker/process/'+slug));await expect(p.locator('#productName')).toBeEnabled();};
  const save=async(slug:string,product:string,ok:number)=>{
   await open(slug);await p.selectOption('#workerWorkDate',{index:1});
   const date=await p.locator('#workerWorkDate').inputValue();
   await p.locator('#productName').fill(product);await p.locator('.autocomplete-menu .autocomplete-option-main').filter({hasText:new RegExp('^'+product+'$')}).click();
   await p.locator('[data-worker-time-part="actual-hours"]').fill('2');await p.locator('#ttOk').fill(String(ok));await p.locator('#ttOk').blur();
   await expect.poll(()=>p.evaluate(({slug,product,ok,date})=>Object.keys(localStorage).some(k=>{try{const d=JSON.parse(localStorage.getItem(k)||'null'),u=JSON.parse(sessionStorage.getItem('user')||'{}');return d?.process===slug&&d.ownerWorkerId===u.worker_id&&d.ownerWorkerCode===u.worker_code&&d.form?.productName===product&&d.form?.workDate===date&&Number(d.form?.ttOk)===ok;}catch{return false;}}),{slug,product,ok,date})).toBe(true);
   return date;
  };
  const resume=async(slug:string,product:string,ok:number,date:string)=>{
   const confirm=p.waitForEvent('dialog',{predicate:d=>d.type()==='confirm'&&d.message().includes('BÁO CÁO ĐANG LÀM DỞ')});
   const nav=p.goto(route('/worker/process/'+slug));const dialog=await confirm;expect(dialog.message()).toContain(product);await dialog.accept();await nav;
   await expect(p.locator('#productName')).toHaveValue(product);await expect(p.locator('#ttOk')).toHaveValue(String(ok));await expect(p.locator('#workerWorkDate')).toHaveValue(date);
  };
  await loginWorker(p,'E2E-ALL');const first=await save('kiem-1','E2ELIFEK1',31);
  const documentMarker=await p.evaluate(()=>{document.documentElement.dataset.draftNavigationProbe='same-document';return performance.timeOrigin;});
  await layout(p,'draft-owner-a-k1');
  // Same component, direct hash switch: no full page reload to mask stale state.
  await open('kiem-2');await expect(p.locator('#productName')).toHaveValue('');await expect(p.locator('#ttOk')).toHaveValue('');
  expect(await p.evaluate(()=>({origin:performance.timeOrigin,marker:document.documentElement.dataset.draftNavigationProbe}))).toEqual({origin:documentMarker,marker:'same-document'});
  expect(await p.evaluate(()=>Object.keys(localStorage).some(k=>{try{const d=JSON.parse(localStorage.getItem(k)||'null');return d?.process==='kiem-2'&&d.ownerWorkerCode==='E2E-ALL'&&d.form?.productName==='E2ELIFEK1';}catch{return false;}}))).toBe(false);
  const second=await save('kiem-2','E2ELIFEK2',42);
  await resume('kiem-1','E2ELIFEK1',31,first);
  await layout(p,'draft-process-resume');
  // Shared physical browser storage: use real logout and login, not new context.
  await p.setViewportSize({width:1440,height:900});
  const logout=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/logout');
  await p.getByRole('button',{name:'Đăng xuất',exact:true}).click();await logout;await expect.poll(()=>hashPath(p)).toBe('/login');
  await loginWorker(p,'E2E-LIFE-K1');await p.setViewportSize({width:390,height:844});
  await open('kiem-1');await expect(p.locator('#productName')).toHaveValue('');await expect(p.locator('#ttOk')).toHaveValue('');
  const third=await save('kiem-1','E2ELIFEK1',73);
  await layout(p,'draft-owner-b-k1');
  await p.setViewportSize({width:1440,height:900});
  const logout2=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/logout');await p.getByRole('button',{name:'Đăng xuất',exact:true}).click();await logout2;
  await loginWorker(p,'E2E-ALL');await p.setViewportSize({width:390,height:844});
  await resume('kiem-1','E2ELIFEK1',31,first);await resume('kiem-2','E2ELIFEK2',42,second);
  // Ensure the peer draft remains independently stored; never overwrite on switch.
  expect(await p.evaluate(({third})=>Object.keys(localStorage).some(k=>{try{const d=JSON.parse(localStorage.getItem(k)||'null');return d?.ownerWorkerCode==='E2E-LIFE-K1'&&d.process==='kiem-1'&&d.form?.workDate===third&&Number(d.form?.ttOk)===73;}catch{return false;}}),{third})).toBe(true);
  await layout(p,'draft-owner-a-restored');expect(diag.errors).toEqual([]);
  console.log('TASK17_E2E03_DRAFT_OWNER_PROCESS_ISOLATION_PASS');
 }finally{await c.close();}
});
