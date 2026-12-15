import { test, expect, type Page } from '@playwright/test';
import { ACCOUNTS, API, currentUiToken, hashPath, loginManagement, loginWorker, phoneContext, route } from './helpers';

// Real browser + real frontend + real backend + real database
// (backend/tests/integration/e2e-server.js). Nothing is mocked and no step is
// skipped for missing credentials: the accounts are seeded by the e2e server.
//
//   pending -> REJECTED -> worker edits the SAME report -> pending -> APPROVED
//
// Excel: workbooks are produced by the Desktop app only, so on the web the
// export page must say so (and link to the Desktop download).

const state = { reportId: 0, workDate: '' };

async function openFirstPendingReport(page: Page) {
  await page.goto(route('/manager/reports'));
  const pendingResponses: unknown[] = [];
  const capture = async (response: import('@playwright/test').Response) => {
    if (new URL(response.url()).pathname.endsWith('/production-temp/pending')) {
      try { const body=await response.json(); pendingResponses.push({url:response.url(),status:response.status(),body}); } catch { /* cancelled requests have no response body */ }
    }
  };
  page.on('response',capture);
  await page.getByRole('button', { name: 'Tháng này' }).click();
  const row = page.getByRole('row').filter({ has: page.getByRole('checkbox', { name: `Chọn báo cáo ${state.reportId}`, exact: true }) });
  try { await expect(row).toContainText(ACCOUNTS.worker.code); }
  finally { console.log('MANAGER_PENDING_LIST',JSON.stringify({reportId:state.reportId,workDate:state.workDate,responses:pendingResponses})); page.off('response',capture); }
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();
  const detail = page.getByRole('complementary', { name: `Chi tiết báo cáo #${state.reportId}` });
  await expect(detail.getByRole('button', { name: 'Từ chối báo cáo', exact: true })).toBeEnabled({ timeout: 20_000 });
  return detail;
}

// Independent read-only validation cases: no invalid case may mutate the DB.
for(const scenario of ['fractional OK','fractional NG','negative deduction','zero hours','missing product'] as const){
  test('XLBV independent '+scenario,async({browser})=>{
    const context=await phoneContext(browser),page=await context.newPage();
    try{
      await loginWorker(page);await page.goto(route('/worker/process/select'));
      await page.getByText('Xử lý bavia').first().click();
      await page.waitForSelector('#productName:not([disabled])');
      await page.selectOption('#workerWorkDate',{index:2});
      await page.locator('input[name=shift]').first().check({force:true});
      if(scenario!=='missing product'){
        await page.locator('#productName').fill('0603');
        await page.locator('.autocomplete-menu .autocomplete-option-main').filter({hasText:/^0603$/}).click();
      }
      await page.locator('.worker-time-part input').first().fill('7');
    await page.getByTestId('xlbv-mapping-fields').getByLabel('Phân loại công việc').selectOption('DIRECT');
    await page.getByTestId('xlbv-mapping-fields').getByLabel('Giờ tính kế hoạch L (giờ)').fill('0');
      const ok=page.locator('#ttOk');await ok.fill('100');
      let posts=0;
      page.on('request',r=>{if(new URL(r.url()).pathname.replace(/\/$/,'')==='/api/production-temp'&&r.method()==='POST')posts++;});
      let message:RegExp;
      if(scenario==='fractional OK'){await ok.fill('12.5');await expect(ok).toHaveValue('12.5');message=/số nguyên/i;}
      else if(scenario==='fractional NG'||scenario==='negative deduction'){
        const ng=scenario==='fractional NG',key=ng?'ng':'deduction';
        const toggle=page.locator('button[aria-controls="worker-'+key+'-options"]');
        if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded','true');
        const option=page.locator('#worker-'+key+'-options input[type=checkbox]').first();
        await option.check();await expect(option).toBeChecked();
        const otherName=page.locator(ng?'#other-ng-name':'#other-deduction-name');
        if(await otherName.count())await otherName.fill('Synthetic validation detail');
        const detail=page.locator(ng?'.worker-ng-grid input[inputmode=numeric]':'.worker-deduction-detail-grid input.worker-deduction-input').first();
        await expect(detail).toBeVisible();await expect(detail).toBeEnabled();
        const invalid=ng?'1.5':'-1';await detail.fill(invalid);await expect(detail).toHaveValue(invalid);
        message=ng?/số nguyên/i:/không âm/i;
      }else if(scenario==='zero hours'){await page.locator('.worker-time-part input').first().fill('0');message=/thời gian/i;}
      else{await expect(page.locator('#productName')).toHaveValue('');message=/sản phẩm/i;}
      await page.getByRole('button',{name:'Nộp dữ liệu'}).click();
      await expect(page.locator('.worker-submit-validation-error')).toContainText(message);
      expect(posts).toBe(0);
    }finally{await context.close();}
  });
}

test.describe.serial('KTC Worker → Manager → Approval → Excel', () => {

  test('worker submits a report through the real phone form', async ({ browser }) => {
    const context = await phoneContext(browser);
    const page = await context.newPage();
    await loginWorker(page);

    await page.goto(route('/worker/process/select'));
    await page.getByText('Xử lý bavia').first().click();
    await page.waitForSelector('#productName:not([disabled])', { timeout: 20_000 });
    await page.selectOption('#workerWorkDate', { index: 1 }); // "Hôm qua"
    await page.locator('input[name=shift]').first().check({ force: true });
    await page.locator('#productName').fill('0603');
    await page.locator('.autocomplete-menu .autocomplete-option-main').filter({ hasText: /^0603$/ }).click();
    await page.locator('.worker-time-part input').nth(0).fill('7');
    await page.getByTestId('xlbv-mapping-fields').getByLabel('Phân loại công việc').selectOption('DIRECT');
    await page.getByTestId('xlbv-mapping-fields').getByLabel('Giờ tính kế hoạch L (giờ)').fill('0');
    await page.locator('#ttOk').fill('100');
    const created = page.waitForResponse((r) => new URL(r.url()).pathname.replace(/\/$/, '') === '/api/production-temp' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Nộp dữ liệu' }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON().extra_data.xlbv_mapping_v1).toMatchObject({version:'xlbv-v1',classification:'DIRECT',eligibleHours:0});
    expect(Number(response.request().postDataJSON().tt_ok)).toBe(100);
    state.reportId = (await response.json()).id;
    state.workDate = response.request().postDataJSON().work_date;
    expect(state.workDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(state.reportId).toBeGreaterThan(0);
    const persisted=await page.request.get(API+'/api/production-temp/'+state.reportId,{headers:{Authorization:'Bearer '+await currentUiToken(page)}});
    expect(persisted.status()).toBe(200);
    expect(Number((await persisted.json()).data.tt_ok)).toBe(100);
    await expect(page.getByText('Báo cáo đã được gửi chờ duyệt')).toBeVisible();
    await context.close();
  });

  test('manager rejects it with a reason', async ({ browser, request }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await loginManagement(page, ACCOUNTS.manager, /^\/manager/);
    await page.goto(route('/manager/report/'+state.reportId+'?source=pending'));
    const savedCard=page.getByTestId('xlbv-saved-kpi');
    await expect(savedCard.getByText('Tổng sản lượng').locator('..').locator('strong')).toHaveText('100');
    await expect(savedCard.getByText('TT định mức').locator('..').locator('strong')).toHaveText('0');
    await expect(savedCard.getByText('% năng suất').locator('..').locator('strong')).toHaveText('—');
    const panel = await openFirstPendingReport(page);
    await panel.getByRole('button', { name: 'Từ chối báo cáo', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Từ chối báo cáo' });
    await dialog.getByLabel('Lý do từ chối', { exact: false }).first().selectOption('Khác');
    await dialog.getByRole('textbox', { name: 'Lý do từ chối cụ thể' }).fill('Nhập sai số lượng OK');
    const rejected = page.waitForResponse((r) => r.url().endsWith('/api/production-temp/reject-selected'));
    page.once('dialog', async prompt => { expect(prompt.message()).toContain('Nhập sai số lượng OK'); await prompt.accept(); });
    await dialog.getByRole('button', { name: 'Xác nhận từ chối 1 báo cáo', exact: true }).click();
    expect((await rejected).status()).toBe(200);

    const detail = await request.get(`${API}/api/production-temp/${state.reportId}`, { headers: { Authorization: `Bearer ${await currentUiToken(page)}` } });
    expect(detail.status()).toBe(200);
    const report = (await detail.json()).data;
    expect(report.status).toBe('rejected');
    expect(report.review_note).toContain('Nhập sai số lượng OK');
    await context.close();
  });

  test('worker sees the reason, edits the SAME report and resubmits it', async ({ browser, request }) => {
    const context = await phoneContext(browser);
    const page = await context.newPage();
    await loginWorker(page);

    // The notification explains what happened…
    await page.goto(route('/worker/notifications'));
    await expect(page.getByText('Báo cáo đã bị từ chối')).toBeVisible();
    await expect(page.getByText(/Nhập sai số lượng OK/)).toBeVisible();
    await expect(page.getByText(/Báo cáo ngày \d{4}-\d{2}-\d{2}/)).toBeVisible();

    // …and the report detail offers the way back in.
    const quantityTrace: unknown[] = [];
    await page.exposeFunction('ktcCaptureEditQuantity', (detail: unknown) => { quantityTrace.push(detail); });

    await page.goto(route(`/worker/history/${state.reportId}?source=temp`));
    // HashRouter navigation may reuse the current document. Register on the
    // actual document after goto and before opening the edit component.
    await page.evaluate(() => window.addEventListener('ktc:edit-quantity-trace', event => {
      void (window as unknown as {ktcCaptureEditQuantity:(detail:unknown)=>Promise<void>}).ktcCaptureEditQuantity((event as CustomEvent).detail);
    }));
    const callout = page.getByTestId('worker-edit-callout');
    await expect(callout).toContainText('Báo cáo đã bị từ chối');
    await expect(callout).toContainText('Nhập sai số lượng OK');
    await expect(page.locator('#ttOk')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Lưu thay đổi' })).toHaveCount(0);
    await callout.getByRole('button', { name: 'Sửa và gửi lại' }).click();
    await expect.poll(() => hashPath(page)).toBe(`/worker/history/${state.reportId}/edit`);

    page.on('request', req => {
      if (req.method() === 'PUT' && /\/api\/production(?:-temp)?\/\d+$/.test(new URL(req.url()).pathname)) {
        quantityTrace.push({stage:'http',ttOk:req.postDataJSON()?.tt_ok});
        console.log('EDIT_QUANTITY_TRACE', JSON.stringify(quantityTrace));
      }
    });
    const okInput = page.locator('#ttOk');
    await expect(okInput).toBeEnabled();
    await expect(okInput).toHaveValue('100');
    await okInput.fill('90');
    await expect(okInput).toHaveValue('90');
    await okInput.blur();
    await expect(okInput).toHaveValue('90');
    console.log('WORKER_STATE_BEFORE_SUBMIT', JSON.stringify(quantityTrace));
    expect(quantityTrace.length, 'worker state trace must be captured in the current document').toBeGreaterThan(0);
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/production-temp/${state.reportId}`) && r.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Lưu thay đổi' }).click();
    const resubmitted = await saved;
    expect(resubmitted.status()).toBe(200);
    expect(resubmitted.request().postDataJSON().tt_ok).toBe(90);
    expect(resubmitted.request().postDataJSON().expected_updated_at).toBeTruthy();

    const detail = await request.get(`${API}/api/production-temp/${state.reportId}`, { headers: { Authorization: `Bearer ${await currentUiToken(page)}` } });
    const report = (await detail.json()).data;
    expect(Number(report.id)).toBe(state.reportId);
    expect(report.updated_at).toBeTruthy();
    expect(report.status).toBe('pending');
    expect(Number(report.tt_ok)).toBe(90);
    expect(report.review_note ?? null).toBeNull();
    expect(String(report.work_date).slice(0,10)).toBe(state.workDate);
    await page.goto(route(`/worker/history/${state.reportId}/edit`));
    await expect(page.locator('#ttOk')).toHaveValue('90');
    await page.reload();
    await expect(page.locator('#ttOk')).toHaveValue('90');
    await context.close();
  });

  test('manager approves the corrected report; Excel page explains the Desktop requirement', async ({ browser, request }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await loginManagement(page, ACCOUNTS.manager, /^\/manager/);
    const panel = await openFirstPendingReport(page);

    const approved = page.waitForResponse((r) => r.url().endsWith('/api/production-temp/approve-selected'));
    await panel.getByRole('button', { name: 'Duyệt báo cáo', exact: true }).click();
    expect((await approved).status()).toBe(200);

    const detail = await request.get(`${API}/api/production-temp/${state.reportId}`, { headers: { Authorization: `Bearer ${await currentUiToken(page)}` } });
    expect((await detail.json()).data.status).toBe('approved');

    await page.goto(route('/manager/approved'));
    await page.getByRole('button', { name: 'Tháng này' }).click();
    await expect(page.locator('main')).toContainText(ACCOUNTS.worker.code);
    await expect(page.getByTestId('desktop-excel-notice')).toBeVisible();

    await page.goto(route('/manager/export'));
    await expect(page.getByTestId('desktop-excel-notice')).toContainText('KTC Desktop');
    await expect(page.getByRole('link', { name: 'Tải KTC Desktop' })).toHaveAttribute('href', /github\.com\/.+\/releases/);
    await context.close();
  });
});

// Browser form coverage is deliberately separate from HTTP lifecycle coverage.
// The original restricted worker and its review lifecycle remain unchanged.
test.describe('All nine assigned production forms',()=>{
 const cases=[['GC','cat-long'],['MAI','mai'],['DO','do'],['K1','kiem-1'],['K2','kiem-2'],['CAN','can'],['EP','ep'],['XLBV','bavia'],['SX3','sx3']] as const;
 for(const [code,slug] of cases){
  test(`${code}: assigned worker opens real production form on phone`,async({browser})=>{
   const context=await phoneContext(browser);
   try{const page=await context.newPage();await loginWorker(page,'E2E-ALL');await page.goto(route('/worker/process/select'));
    const card=page.locator('.worker-process-card').filter({has:page.locator('.worker-process-code').getByText(code,{exact:true})});
    await expect(card).toHaveCount(1);await card.click();await expect.poll(()=>hashPath(page)).toBe('/worker/process/'+slug);
    await expect(page.locator('#workerWorkDate')).toBeVisible({timeout:20000});
    await expect(page.getByRole('button',{name:'Nộp dữ liệu'})).toBeVisible();
   }finally{await context.close();}
  });
 }
});

// Parameterized real browser lifecycle. API reads verify persisted state.
test.describe('Production process browser lifecycle', () => {
 for (const [code,slug] of [['GC','cat-long'],['K1','kiem-1'],['K2','kiem-2'],['SX3','sx3'],['CAN','can'],['EP','ep'],['DO','do']] as const) {
  test(`${code}: submit, pending edit, approve, concurrent approved edit and restore`, async ({browser,request}) => {
   test.setTimeout(120000);
   const mobile=await phoneContext(browser);
   const desktop=await browser.newContext({viewport:{width:1440,height:900}});
   try {
    const worker=await mobile.newPage(), manager=await desktop.newPage();
    const workerCode='E2E-LIFE-'+code, product='E2ELIFE'+code;
    const machine=['CAN','EP','DO'].includes(code);
    const initialOk=code==='CAN'?12.35:40, editedOk=code==='CAN'?13.25:35;
    const productSelector=machine?'#machineProduct-0':'#productName';
    const quantitySelector=machine?'.machine-quantity-ok input':'#ttOk';
    async function choose(selector:string,value:string) {
      const input=worker.locator(selector);
      await expect(input).toBeEnabled({timeout:20000});
      await input.fill(value);
      const option=worker.locator('.autocomplete-menu .autocomplete-option-main').filter({hasText:new RegExp('^'+value+'
    }
    await loginWorker(worker,workerCode);
    await worker.goto(route('/worker/process/'+slug));
    if(code==='GC') {
      await worker.getByRole('button',{name:'Lồng',exact:true}).click();
      await worker.getByRole('button',{name:'Tay',exact:true}).click();
    }
    await worker.selectOption('#workerWorkDate',{index:1});
    await worker.locator('input[name=shift]').first().check({force:true});
    if(machine){
      await choose('#machineNo-0','E2ELIFEM'+code);
      if(code==='CAN') await worker.getByPlaceholder('Nhập mã nguyên liệu').fill('SYNTH-MATERIAL');
    }
    await choose(productSelector,product);
    await worker.locator(machine?'[data-machine-time-part="hours"]':'.worker-time-part input').first().fill('2');
    await test.step('Complete required process-specific fields', async () => {
      if(code==='EP') await worker.locator('.machine-quantity-ng input').fill('0');
      if(code==='CAN'||code==='EP'){
        await expect(worker.locator('[data-machine-time-part="hours"]').first()).toHaveValue('2');
        await expect(worker.locator('[data-machine-time-part="minutes"]').first()).toBeVisible();
      }
      await worker.locator(quantitySelector).fill(String(initialOk));
      await worker.locator(quantitySelector).blur();
    });
    if(code==='CAN') await test.step('CAN rejects invalid browser inputs before any create request',async()=>{
      const hours=worker.locator('[data-machine-time-part="hours"]').first();
      const ok=worker.locator(quantitySelector), error=worker.locator('.worker-submit-validation-error');
      let posts=0;
      const observe=(r:import('@playwright/test').Request)=>{if(/^\/api\/production-temp\/?$/.test(new URL(r.url()).pathname)&&r.method()==='POST')posts++;};
      worker.on('request',observe);
      const reject=async(pattern:RegExp)=>{
        const before=posts;
        await worker.getByRole('button',{name:'Nộp dữ liệu'}).click();
        await expect(error).toBeVisible();
        await expect(error).toContainText(pattern);
        expect(posts).toBe(before);
      };
      try{
        await hours.fill('0');
        await reject(/thời gian thực tế phải lớn hơn 0/i);
        await hours.fill('2');
        await ok.fill('-1');
        await reject(/kg không âm/);
        // Freeze the old delayed-focus window: a correction must not be
        // interrupted by a callback belonging to the previous rejection.
        await worker.clock.install();
        await ok.fill('12.345');
        await reject(/hai chữ số thập phân/);
        await expect(ok).toBeFocused();
        await ok.fill(String(initialOk));
        const ng=worker.locator('.machine-quantity-ng input');
        await ng.fill('0.15');
        await worker.clock.runFor(40);
        await expect(ng).toBeFocused();
        await expect(ok).toHaveValue('12.35');
        await expect(ng).toHaveValue('0.15');
        await ng.blur();
        await reject(/tổng chi tiết lỗi/);
        await ng.fill('0');
        await ng.blur();
        const deductions=worker.locator('.machine-worker-deduction-box');
        await deductions.locator('button.worker-dropdown-title').click();
        const option=deductions.locator('input[type=checkbox]').first();
        await option.check();
        const minutes=worker.locator('.machine-worker-deduction-detail-grid input.worker-deduction-input').first();
        await minutes.fill('30');
        await hours.fill('12');
        await expect(hours).toHaveValue('2');
        expect(posts).toBe(0);
        await hours.fill('13');
        await expect(hours).toHaveValue('2');
        expect(posts).toBe(0);
        await option.uncheck();
        await deductions.locator('button.worker-dropdown-title').click();
        expect(posts).toBe(0);
      }finally{worker.off('request',observe);}
    });
    if(code==='EP') await test.step('EP rejects invalid input without creating a report',async()=>{
      const ok=worker.locator(quantitySelector),ng=worker.locator('.machine-quantity-ng input');
      const hours=worker.locator('[data-machine-time-part="hours"]').first();
      const error=worker.locator('.worker-submit-validation-error');
      let posts=0;
      const observe=(r:import('@playwright/test').Request)=>{if(/^\/api\/production-temp\/?$/.test(new URL(r.url()).pathname)&&r.method()==='POST')posts++;};
      worker.on('request',observe);
      const reject=async(pattern:RegExp)=>{
        const before=posts;
        await worker.getByRole('button',{name:'Nộp dữ liệu'}).click();
        await expect(error).toBeVisible();
        await expect(error).toContainText(pattern);
        expect(posts).toBe(before);
      };
      try{
        await hours.fill('0');
        await expect(hours).toHaveValue('0');
        await reject(/thời gian thực tế phải lớn hơn 0/i);
        await hours.fill('2');
        // Integer input must never retain a decimal value. The UI rejects
        // non-digit characters before the production validator sees them.
        await ok.fill('12.5');
        await expect(ok).not.toHaveValue('12.5');
        expect(posts).toBe(0);
        await ok.fill(String(initialOk));await ok.blur();
        await ng.fill('1');await ng.blur();await reject(/tổng chi tiết lỗi/);
        await ng.fill('0');await ng.blur();
        const deductions=worker.locator('.machine-worker-deduction-box');
        await deductions.locator('button.worker-dropdown-title').click();
        const option=deductions.locator('input[type=checkbox]').first();
        await option.check();
        await worker.locator('.machine-worker-deduction-detail-grid input.worker-deduction-input').first().fill('30');
        await hours.fill('12');
        await expect(hours).toHaveValue('2');
        expect(posts).toBe(0);
        await hours.fill('13');
        await expect(hours).toHaveValue('2');
        expect(posts).toBe(0);
        await option.uncheck();await deductions.locator('button.worker-dropdown-title').click();
        expect(posts).toBe(0);
      }finally{worker.off('request',observe);}
    });
    const created=await test.step('Submit valid report and verify HTTP response', async () => {
      const submit=worker.waitForResponse(r=>['/api/production-temp','/api/production-temp/'].includes(new URL(r.url()).pathname)&&r.request().method()==='POST',{timeout:20000});
      try {
        await worker.getByRole('button',{name:'Nộp dữ liệu'}).click();
        return await submit;
      } catch(error) {
        await submit.catch(()=>undefined);
        console.log('LIFECYCLE_SUBMIT_DIAGNOSTIC',JSON.stringify({code,route:hashPath(worker),formText:await worker.locator('main').innerText().catch(()=>''),invalid:await worker.locator('input:invalid').evaluateAll(inputs=>inputs.map(input=>({id:input.id,message:(input as HTMLInputElement).validationMessage}))).catch(()=>[])}));
        throw error;
      }
    });
    expect(created.status(),await created.text()).toBe(201);
    if(code==='CAN'||code==='EP'){
      const sent=created.request().postDataJSON();
      const line=sent.machine_lines[0];
      expect(Number(line.machine_time_hours)).toBe(2);
      expect(line.participation_start_at ?? null).toBeNull();
      expect(line.participation_end_at ?? null).toBeNull();
    }
    const id=Number((await created.json()).id);expect(id).toBeGreaterThan(0);
    const wh={Authorization:'Bearer '+await currentUiToken(worker)};
    const read=async(url:string,headers:Record<string,string>)=>{const res=await request.get(API+url,{headers});expect(res.status(),await res.text()).toBe(200);return (await res.json()).data;};
    const temp='/api/production-temp/'+id;
    const initial=await read(temp,wh);expect(initial.status).toBe('pending');expect(Number(initial.tt_ok)).toBe(initialOk);if(machine){expect(initial.machine_lines).toHaveLength(1);expect(Number(initial.machine_lines[0].ok_quantity)).toBe(initialOk);expect(initial.machine_lines[0].machine_code).toBe('E2ELIFEM'+code);}expect(Number(initial.standard_output)).toBe(100);
    await worker.goto(route('/worker/history/'+id+'/edit'));
    if(code==='EP'){
      await expect(worker.locator('[data-machine-time-part="hours"]').first()).toHaveValue('2');
    }
    const quantity=worker.locator(quantitySelector);await expect(quantity).toHaveValue(String(initialOk));await quantity.fill(String(editedOk));await quantity.blur();
    const save=worker.waitForResponse(r=>new URL(r.url()).pathname===temp&&r.request().method()==='PUT');await worker.getByRole('button',{name:'Lưu thay đổi'}).click();
    const saved=await save;expect(saved.status(),await saved.text()).toBe(200);expect(saved.request().postDataJSON().expected_updated_at).toBeTruthy();expect(Number((await read(temp,wh)).tt_ok)).toBe(editedOk);
    if(code==='GC'){expect(Number(initial.training_percent_snapshot)).toBe(50);expect(Number(initial.standard_version_id)).toBeGreaterThan(0);expect(initial.machine_lines||[]).toHaveLength(0);expect(Number(initial.actual_time)).toBe(2);}
    await loginManagement(manager,{code:code==='GC'?'e2e-gc-life-manager':'e2e-life-manager',password:ACCOUNTS.manager.password},new RegExp('^/manager'));
    await manager.goto(route('/manager/reports'));await manager.getByRole('button',{name:'Tháng này'}).click();
    const row=manager.getByRole('row').filter({has:manager.getByRole('checkbox',{name:'Chọn báo cáo '+id,exact:true})});await expect(row).toContainText(workerCode);await row.click();
    const panel=manager.getByRole('complementary',{name:'Chi tiết báo cáo #'+id});
    const approval=manager.waitForResponse(r=>r.url().endsWith('/api/production-temp/approve-selected'));await panel.getByRole('button',{name:'Duyệt báo cáo',exact:true}).click();
    const approved=await approval;expect(approved.status(),await approved.text()).toBe(200);const approvedId=Number((await approved.json()).data.approved_ids[0]);expect(approvedId).toBeGreaterThan(0);
    const mh={Authorization:'Bearer '+await currentUiToken(manager)}, url='/api/production/'+approvedId;
    const before=await read(url,mh);expect(before.status).toBe('approved');expect(Number(before.tt_ok)).toBe(editedOk);
    // A different worker must not read or mutate this report, even with process assignment.
    const outsider=await browser.newContext();
    try {
      const outsiderPage=await outsider.newPage();
      await loginWorker(outsiderPage,'E2E-ALL');
      const outsiderHeaders={Authorization:'Bearer '+await currentUiToken(outsiderPage)};
      const forbidden=await request.get(API+url,{headers:outsiderHeaders});
      expect([403,404]).toContain(forbidden.status());
      const forbiddenEdit=await request.put(API+url,{headers:outsiderHeaders,data:{note:'Unauthorized edit',reason:'E2E ownership boundary',expected_updated_at:before.updated_at}});
      expect([403,404]).toContain(forbiddenEdit.status());
      const unchanged=await read(url,mh);
      expect(unchanged.updated_at).toBe(before.updated_at);
      expect(unchanged.note).toBe(before.note);
    } finally { await outsider.close(); }
    // Use actual API concurrency for the race; never simulate a successful write.
    const change=await request.put(API+url,{headers:mh,data:{note:'Browser lifecycle baseline',reason:'Synthetic E2E edit',expected_updated_at:before.updated_at}});expect(change.status(),await change.text()).toBe(200);const version=Number((await change.json()).version);expect(version).toBeGreaterThan(0);
    const baseline=await read(url,mh);
    const race=await Promise.all(['A','B'].map(note=>request.put(API+url,{headers:mh,data:{note:'Concurrent '+note,reason:'Synthetic E2E race',expected_updated_at:baseline.updated_at}})));
    expect(race.map(r=>r.status()).sort()).toEqual([200,409]);const winner=await read(url,mh);expect(winner.note).toBe(race[0].status()===200?'Concurrent A':'Concurrent B');
    const restore=await request.post(API+url+'/versions/'+version+'/restore',{headers:mh,data:{expected_updated_at:winner.updated_at,reason:'Synthetic E2E restore'}});expect(restore.status(),await restore.text()).toBe(200);
    const final=await read(url,mh);expect(final.note).toBe('Browser lifecycle baseline');expect(Number(final.tt_ok)).toBe(editedOk);if(machine){expect(final.machine_lines).toHaveLength(1);expect(Number(final.machine_lines[0].ok_quantity)).toBe(editedOk);expect(final.machine_lines[0].machine_code).toBe('E2ELIFEM'+code);}expect(Number(final.standard_output)).toBe(100);
    if(code==='GC'){
      expect(Number(final.training_percent_snapshot)).toBe(50);
      expect(Number(final.standard_version_id)).toBe(Number(initial.standard_version_id));
      expect(Number(final.actual_time)).toBe(2);
      expect(Number(final.actual_output)).toBe(editedOk);
      expect(final.machine_lines||[]).toHaveLength(0);
      const adminContext=await browser.newContext();
      try {
        const admin=await adminContext.newPage();
        await loginManagement(admin,ACCOUNTS.admin,new RegExp('^/admin'));
        const ah={Authorization:'Bearer '+await currentUiToken(admin)};
        const day=String(final.work_date).slice(0,10);
        const response=await request.get(API+'/api/reports/export-excel/company-data',{headers:ah,params:{date:day,process_codes:'GC',fresh:1}});
        expect(response.status(),await response.text()).toBe(200);
        const exported=(await response.json()).data.processes.GC.reports.find((x:any)=>Number(x.id)===approvedId);
        expect(exported).toBeTruthy();expect(Number(exported.tt_ok)).toBe(editedOk);expect(Number(exported.standard_output)).toBe(100);
      }finally{await adminContext.close();}
      console.log('TASK17_GC_MANUAL_LIFECYCLE_EXPORT_API_PASS');
    }
    await manager.goto(route('/manager/approved'));await manager.getByRole('button',{name:'Tháng này'}).click();await expect(manager.locator('main')).toContainText(workerCode);
    if(code==='CAN'||code==='EP') await test.step('Dashboard renders actual API accounting',async()=>{
      const isSummary=(r:import('@playwright/test').Response)=>new URL(r.url()).pathname==='/api/dashboard/summary'&&r.request().method()==='GET';
      const first=manager.waitForResponse(isSummary);
      await manager.goto(route('/manager'));
      expect((await first).status()).toBe(200);
      await expect(manager.getByLabel('Chọn khoảng thời gian')).toBeVisible();
      const summary=manager.waitForResponse(r=>isSummary(r)&&new URL(r.url()).searchParams.get('from')?.endsWith('-01')===true);
      await manager.getByLabel('Chọn khoảng thời gian').selectOption('thisMonth');
      const response=await summary;
      expect(response.status()).toBe(200);
      const data=(await response.json()).data;
      // Mixed-process summary deliberately returns null for unavailable totals.
      // Assert the actual UI null contract, then check CAN alone independently.
      const fmt=(n:unknown)=>n==null?'—':new Intl.NumberFormat('vi-VN',{maximumFractionDigits:2}).format(Number(n));
      const cards=manager.locator('.dashboard-kpi-card');
      for(const [label,value] of [['Sản lượng OK',data.total_ok],['Sản lượng NG',data.total_ng],['Tổng giờ công',data.worker_performance.actual_worker_hours]] as const){
        await expect(cards.filter({hasText:label}).locator('strong')).toContainText(fmt(value));
      }
      const total=data.total_ok==null||data.total_ng==null?null:Number(data.total_ok)+Number(data.total_ng);
      await expect(manager.locator('.dashboard-daily-summary')).toContainText('Tổng sản lượng: '+fmt(total));
      const processId=Number(final.process_id);expect(processId).toBeGreaterThan(0);
      const day=String(final.work_date).slice(0,10);
      const scoped=await request.get(API+'/api/dashboard/summary',{headers:mh,params:{from:day,to:day,process_id:processId}});
      expect(scoped.status()).toBe(200);
      const can=(await scoped.json()).data;
      const workerRow=can.worker_summary.find((x:any)=>Number(x.worker_id)===Number(final.worker_id));
      expect(workerRow).toBeTruthy();
      expect(Number(workerRow.actual_output)).toBe(editedOk);
      expect(Number(workerRow.planned_output)).toBe(Number(final.standard_output)*Number(final.actual_time));
      expect(Number(workerRow.worker_hours)).toBe(Number(final.actual_time));
      expect(Number(can.total_ok)).toBeGreaterThanOrEqual(editedOk);
      expect(Number(can.machine_performance.total_machine_hours)).toBeGreaterThanOrEqual(Number(final.machine_lines[0].machine_time_hours));
      const detailResponse=manager.waitForResponse(r=>isSummary(r)&&new URL(r.url()).searchParams.get('process_id')===String(processId));
      await manager.goto(route('/manager/processes/'+processId));
      const detail=await detailResponse;expect(detail.status()).toBe(200);
      const k=(await detail.json()).data;
      const unit=code==='CAN'?'kg':'sp';
      const group=manager.getByRole('region',{name:code==='CAN'?'KPI Cán':'KPI Ép'});
      expect(k.deduction_hours).not.toBeNull();
      expect(k.machine_performance.maximum_output).toBeGreaterThan(0);
      const expected=[['KQSX',fmt(Number(k.total_ok)+Number(k.total_ng))+' '+unit],['OK / NG',fmt(k.total_ok)+' / '+fmt(k.total_ng)+' '+unit],['Định mức kế hoạch',fmt(k.plan_summary.find((x:any)=>Number(x.process_id)===processId).planned_quantity)+' '+unit],['Hiệu suất máy',fmt(k.machine_performance.counted_output/k.machine_performance.maximum_output*100)+'%'],['Giờ máy',fmt(k.machine_performance.total_machine_hours)+' giờ'],['Giờ công',fmt(k.worker_performance.actual_worker_hours)+' giờ'],['Khấu trừ',fmt(k.deduction_hours)+' giờ']];
      await expect(group).toBeVisible();
      await expect(group.locator('article')).toHaveCount(expected.length);
      // Playwright filter.has is evaluated relative to each article.
      // A region-prefixed inner locator searches for a nested region that does not exist.
      for(const [label,value] of expected){
        const card=group.locator('article').filter({has:manager.getByText(label,{exact:true})});
        await expect(card).toHaveCount(1);
        await expect(card.locator('strong')).toHaveText(value);
      }

    });
   }finally{await mobile.close();await desktop.close();}
  });
 }
});


test('MAI: repeated machine/product runs retain child identity through browser lifecycle', async ({ browser, request }) => {
  test.setTimeout(180000);
  const mobile = await phoneContext(browser);
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const worker = await mobile.newPage();
    const manager = await desktop.newPage();
    const runs = [
      { machine: 'E2EMA', product: 'E2EMX', rate: 100, ok: 40 },
      { machine: 'E2EMA', product: 'E2EMY', rate: 120, ok: 50 },
      { machine: 'E2EMA', product: 'E2EMX', rate: 100, ok: 30 },
      { machine: 'E2EMB', product: 'E2EMY', rate: 120, ok: 60 },
    ];
    await loginWorker(worker, 'E2E-LIFE-MAI');
    await worker.goto(route('/worker/process/mai'));
    await expect(worker.locator('#machineNo-0')).toBeEnabled({ timeout: 20000 });
    await worker.selectOption('#workerWorkDate', { index: 1 });
    const date = await worker.locator('#workerWorkDate').inputValue();
    await worker.locator('input[name=shift]').first().check({ force: true });
    await worker.locator('.worker-machine-count select').selectOption('4');
    await expect(worker.locator('.machine-line')).toHaveCount(4);
    async function choose(selector: string, value: string) {
      const input = worker.locator(selector);
      await expect(input).toBeEnabled();
      await input.fill(value);
      await worker.locator('.autocomplete-menu .autocomplete-option-main').filter({ hasText: new RegExp('^' + value + '$') }).click();
    }
    for (const [index, run] of runs.entries()) {
      await choose('#machineNo-' + index, run.machine);
      await choose('#machineProduct-' + index, run.product);
      const card = worker.locator('.machine-line').nth(index);
      await card.locator('[data-machine-time-part="hours"]').fill('1');
      await card.locator('.machine-quantity-ok input').fill(String(run.ok));
    }
    // Advance browser timers across the create-page success redirect after
    // navigating to the persisted child. API requests remain real.
    await worker.clock.install();
    const submission = worker.waitForResponse(r => /^\/api\/production-temp\/?$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST');
    await worker.getByRole('button', { name: 'Nộp dữ liệu' }).click();
    const created = await submission;
    expect(created.status(), await created.text()).toBe(201);
    const body = await created.json();
    const ids: number[] = body.ids.map(Number);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect(ids.every(id => Number.isSafeInteger(id) && id > 0)).toBe(true);
    expect(created.request().postDataJSON().machine_lines).toHaveLength(4);
    const wh = { Authorization: 'Bearer ' + await currentUiToken(worker) };
    async function get(url: string, headers: Record<string, string>) {
      const response = await request.get(API + url, { headers });
      expect(response.status(), await response.text()).toBe(200);
      return response.json();
    }
    const read = async (url: string, headers: Record<string, string>) => (await get(url, headers)).data;
    function checkRun(row: any, run: typeof runs[number], ok: number) {
      expect(Number(row.tt_ok)).toBe(ok);
      expect(Number(row.tt_ng)).toBe(0);
      expect(Number(row.actual_output)).toBe(ok);
      expect(Number(row.standard_output)).toBe(run.rate);
      expect(Number(row.training_percent_snapshot)).toBe(50);
      expect(Number(row.actual_time)).toBe(1);
      expect(row.machine_lines).toHaveLength(1);
      const line = row.machine_lines[0];
      expect(line.machine_code).toBe(run.machine);
      expect(line.product_code).toBe(run.product);
      expect(Number(line.ok_quantity)).toBe(ok);
      expect(Number(line.standard_output)).toBe(run.rate);
      expect(Number(line.standard_version_id)).toBeGreaterThan(0);
      return line;
    }
    const pending = await Promise.all(ids.map(id => read('/api/production-temp/' + id, wh)));
    const originalLines = pending.map((row, index) => {
      expect(row.status).toBe('pending');
      expect(Number(row.id)).toBe(ids[index]);
      return checkRun(row, runs[index], runs[index].ok);
    });
    expect(new Set(originalLines.map(line => Number(line.id))).size).toBe(4);
    expect(Number(originalLines[0].standard_version_id)).toBe(Number(originalLines[2].standard_version_id));

    // Edit only the second occurrence of the same machine/product, not its sibling.
    const target = ids[2];
    const temp = '/api/production-temp/' + target;
    const editPath = '/worker/history/' + target + '/edit';
    await worker.goto(route(editPath));
    await worker.clock.runFor(1000);
    await expect.poll(() => hashPath(worker)).toBe(editPath);
    const lineId = Number(originalLines[2].id);
    expect(Number.isSafeInteger(lineId) && lineId > 0).toBe(true);
    const targetLine = worker.locator(`.machine-line[data-machine-line-id="${lineId}"]`);
    await expect(targetLine).toHaveCount(1);
    await expect(worker.locator('.machine-line[data-machine-line-id="' + Number(originalLines[0].id) + '"]')).toHaveCount(0);
    const quantity = targetLine.locator('.machine-quantity-ok input');
    await expect(quantity).toHaveCount(1);
    await expect(quantity).toHaveValue('30');
    await quantity.fill('35');
    await quantity.blur();
    const saving = worker.waitForResponse(r => new URL(r.url()).pathname === temp && r.request().method() === 'PUT');
    await worker.getByRole('button', { name: 'Lưu thay đổi' }).click();
    const saved = await saving;
    expect(saved.status(), await saved.text()).toBe(200);
    expect(saved.request().postDataJSON().expected_updated_at).toBeTruthy();
    for (const [index, id] of ids.entries()) {
      const row = await read('/api/production-temp/' + id, wh);
      expect(Number(row.id)).toBe(id);
      expect(row.status).toBe('pending');
      const line = checkRun(row, runs[index], index === 2 ? 35 : runs[index].ok);
      expect(Number(line.standard_version_id)).toBe(Number(originalLines[index].standard_version_id));
    }

    await loginManagement(manager, { code: 'e2e-mai-manager', password: ACCOUNTS.manager.password }, /^\/manager/);
    const mh = { Authorization: 'Bearer ' + await currentUiToken(manager) };
    const approvedIds: number[] = [];
    for (const id of ids) {
      await manager.goto(route('/manager/reports'));
      await manager.getByRole('button', { name: 'Tháng này' }).click();
      const row = manager.getByRole('row').filter({ has: manager.getByRole('checkbox', { name: 'Chọn báo cáo ' + id, exact: true }) });
      await expect(row).toContainText('E2E-LIFE-MAI');
      await row.click();
      const panel = manager.getByRole('complementary', { name: 'Chi tiết báo cáo #' + id });
      const approving = manager.waitForResponse(r => r.url().endsWith('/api/production-temp/approve-selected'));
      await panel.getByRole('button', { name: 'Duyệt báo cáo', exact: true }).click();
      const approved = await approving;
      expect(approved.status(), await approved.text()).toBe(200);
      const result = await approved.json();
      expect(result.data.approved_ids).toHaveLength(1);
      approvedIds.push(Number(result.data.approved_ids[0]));
    }
    expect(new Set(approvedIds).size).toBe(4);
    const approvedRows = await Promise.all(approvedIds.map(id => read('/api/production/' + id, mh)));
    const approvedLines = approvedRows.map((row, index) => {
      expect(row.status).toBe('approved');
      expect(Number(row.source_temp_id)).toBe(ids[index]);
      const line = checkRun(row, runs[index], index === 2 ? 35 : runs[index].ok);
      expect(Number(line.standard_version_id)).toBe(Number(originalLines[index].standard_version_id));
      return line;
    });

    const url = '/api/production/' + approvedIds[2];
    await manager.goto(route('/manager/report/' + approvedIds[2] + '/edit?source=approved'));
    const editor = manager.getByTestId('approved-mai-do-quantity-editor');
    await expect(editor).toBeVisible();
    await expect(editor.locator('#approved-ok-0')).toHaveValue('35');
    await editor.locator('#approved-ok-0').fill('36');
    await manager.locator('#approved-change-reason').fill('Synthetic MAI quantity correction');
    const editing = manager.waitForResponse(r => new URL(r.url()).pathname === url && r.request().method() === 'PUT');
    await manager.getByRole('button', { name: 'Lưu thay đổi' }).click();
    const edited = await editing;
    expect(edited.status(), await edited.text()).toBe(200);
    const version = Number((await edited.json()).version);
    expect(version).toBeGreaterThan(0);
    const baseline = await read(url, mh);
    expect(Number(checkRun(baseline, runs[2], 36).id)).toBe(Number(approvedLines[2].id));
    const race = await Promise.all([37, 38].map(ok => request.put(API + url, { headers: mh, data: {
      reason: 'Synthetic MAI concurrent edit', expected_updated_at: baseline.updated_at,
      machine_lines: [{ id: Number(approvedLines[2].id), ok_quantity: ok, ng_quantity: 0, actual_quantity: ok, defects: [] }],
    } })));
    expect(race.map(r => r.status()).sort()).toEqual([200, 409]);
    const winner = await read(url, mh);
    expect(Number(checkRun(winner, runs[2], race[0].status() === 200 ? 37 : 38).id)).toBe(Number(approvedLines[2].id));
    const restoring = await request.post(API + url + '/versions/' + version + '/restore', { headers: mh, data: {
      expected_updated_at: winner.updated_at, reason: 'Synthetic MAI restore',
    } });
    expect(restoring.status(), await restoring.text()).toBe(200);
    for (const [index, id] of approvedIds.entries()) {
      const row = await read('/api/production/' + id, mh);
      expect(Number(row.source_temp_id)).toBe(ids[index]);
      const line = checkRun(row, runs[index], index === 2 ? 36 : runs[index].ok);
      expect(Number(line.standard_version_id)).toBe(Number(originalLines[index].standard_version_id));
    }

    const summary = await get('/api/production/?date_from=' + date + '&date_to=' + date + '&monthly_worker_summary=1', mh);
    const workerId = Number(approvedRows[0].worker_id);
    const monthly = summary.mai_do_monthly_summary.find((row: any) => Number(row.worker_id) === workerId && row.process_code === 'MAI');
    expect(monthly).toBeTruthy();
    expect(monthly.report_count).toBe(4);
    expect(monthly.actual_output).toBe(186);
    expect(monthly.planned_output).toBe(220);
    const dashboard = await read('/api/dashboard/summary?from=' + date + '&to=' + date + '&process_id=' + approvedRows[0].process_id, mh);
    const workerSummary = dashboard.worker_summary.find((row: any) => Number(row.worker_id) === workerId);
    expect(workerSummary).toBeTruthy();
    expect(workerSummary.actual_output).toBe(186);
    expect(workerSummary.planned_output).toBe(220);
    expect(workerSummary.worker_hours).toBe(4);
    const admin = await desktop.newPage();
    await loginManagement(admin, ACCOUNTS.admin, /^\/admin/);
    const ah = { Authorization: 'Bearer ' + await currentUiToken(admin) };
    const exported = await read('/api/reports/export-excel/company-data?date=' + date + '&process_codes=MAI&fresh=1', ah);
    const reports = exported.processes.MAI.reports.filter((row: any) => approvedIds.includes(Number(row.id)));
    expect(reports).toHaveLength(4);
    for (const [index, id] of approvedIds.entries()) {
      const row = reports.find((item: any) => Number(item.id) === id);
      expect(row).toBeTruthy();
      expect(Number(row.tt_ok)).toBe(index === 2 ? 36 : runs[index].ok);
      expect(Number(row.standard_output)).toBe(runs[index].rate);
    }
  } finally {
    await mobile.close();
    await desktop.close();
  }
});


test('XLBV dashboard actual API renders unavailable and zero distinctly',async({browser})=>{
 const context=await browser.newContext(),page=await context.newPage();
 try{
  await loginManagement(page,{code:'e2e-dash-manager',password:ACCOUNTS.manager.password},/^\/manager/);
  const token=await currentUiToken(page);
  const header={Authorization:'Bearer '+token};
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'});
  const summary=await page.request.get(API+'/api/dashboard/summary?from='+today+'&to='+today,{headers:header});
  expect(summary.status()).toBe(200);
  const data=(await summary.json()).data;
  expect(data.worker_performance.efficiency_percent).toBeNull();
  const process=data.processes.find((p:{process_code:string})=>p.process_code==='XLBV');expect(process).toBeTruthy();
  const loaded=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/dashboard/summary')&&new URL(r.url()).searchParams.get('process_id')===String(process.id));
  await page.goto(route('/manager/processes/'+process.id));
  const response=await loaded;expect(response.status()).toBe(200);
  const d=(await response.json()).data;
  expect(d.total_ok).toBeNull();
  await expect(page.locator('.ptd-kpis').first().locator('article').nth(0).locator('strong')).toContainText('—');
  await expect(page.locator('.ptd-kpis').first().locator('article').nth(1).locator('strong')).toContainText('—');
  await expect(page.locator('.ptd-kpis').first().locator('article').nth(2).locator('strong')).toHaveText('—');
  await expect(page.locator('.ptd-donut')).toHaveCSS('background-color','rgb(229, 231, 235)');
  await page.getByRole('tab',{name:'Sản phẩm'}).click();
  const table=page.locator('.ptd-table tbody');
  await expect(table.getByRole('row').filter({hasText:'UI-ZERO'}).locator('td').nth(3)).toHaveText('0');
  await expect(table.getByRole('row').filter({hasText:'UI-VALID'}).locator('td').nth(3)).toHaveText('93');
  await expect(table.getByRole('row').filter({hasText:'UI-INVALID'}).locator('td').nth(3)).toHaveText('—');
  await page.getByLabel('Sắp xếp').selectOption('actual');
  await expect(table.getByRole('row').last()).toContainText('UI-INVALID');
  await page.getByRole('tab',{name:'Công nhân'}).click();
  const worker=table.getByRole('row').filter({hasText:'E2E-DASH'});
  await expect(worker.locator('td').nth(3)).toHaveText('—');
  await expect(worker.locator('td').nth(4)).toHaveText('—');
 }finally{await context.close();}
});


test('XLBV dashboard worker statistics preserve historical unavailable values',async({browser})=>{
 const context=await phoneContext(browser);
 try{
  const page=await context.newPage();await loginWorker(page,'E2E-DASH');
  await page.goto(route('/worker/statistics'));
  await page.getByRole('button',{name:'Tất cả',exact:true}).click();
  await expect(page.locator('.ws-kpi').filter({hasText:'Sản lượng OK'}).locator('strong')).toHaveText('—');
  await expect(page.locator('.ws-kpi').filter({hasText:'Sản lượng NG'}).locator('strong')).toHaveText('—');
  await expect(page.locator('.ws-kpi').filter({hasText:'Giờ làm'}).locator('strong')).toHaveText('12');
 }finally{await context.close();}
});
test('Dashboard shared renderer retains CAN EP SX3 saved quantities and plan contract',async({browser})=>{
 const context=await browser.newContext();
 try{
  const page=await context.newPage();await loginManagement(page,{code:'e2e-dash-manager',password:ACCOUNTS.manager.password},/^\/manager/);
  const headers={Authorization:'Bearer '+await currentUiToken(page)};
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'});
  const response=await page.request.get(API+'/api/dashboard/summary?from='+today+'&to='+today,{headers});
  expect(response.status()).toBe(200);
  const processes=(await response.json()).data.processes;
  for(const [code,product,quantity] of [['CAN','UI-CAN','0'],['EP','UI-EP','80'],['SX3','UI-SX3','20']]){
    const p=processes.find((x:{process_code:string})=>x.process_code===code);expect(p).toBeTruthy();
    const loaded=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/dashboard/summary')&&new URL(r.url()).searchParams.get('process_id')===String(p.id));
    await page.goto(route('/manager/processes/'+p.id));
    const res=await loaded;expect(res.status()).toBe(200);
    const data=(await res.json()).data;
    await page.getByRole('tab',{name:'Sản phẩm'}).click();
    const row=page.locator('.ptd-table tbody').getByRole('row').filter({hasText:product});
    const apiRow=data.product_summary.find((x:{product_code:string})=>x.product_code===product);expect(apiRow).toBeTruthy();
    expect(Number(apiRow.quantity)).toBe(Number(quantity));
    await expect(row.locator('td').nth(3)).toHaveText(quantity);
    const plan=apiRow.planned_quantity==null?'—':Number(apiRow.planned_quantity).toLocaleString('vi-VN',{maximumFractionDigits:1});
    await expect(row.locator('td').nth(2)).toHaveText(plan);
    const achievement=apiRow.planned_quantity>0? (Number(quantity)/Number(apiRow.planned_quantity)*100).toLocaleString('vi-VN',{maximumFractionDigits:1})+'%':'—';
    await expect(row.locator('td').nth(6)).toHaveText(achievement);
  }
 }finally{await context.close();}
});


test('XLBV historical quantities render distinctly in worker history',async({browser})=>{
 const context=await phoneContext(browser);
 try{
  const page=await context.newPage();await loginWorker(page,'E2E-DASH');await page.goto(route('/worker/history'));
  for(const [product,expected] of [['UI-ZERO','0'],['UI-VALID','90'],['UI-INVALID','—']]){
   const row=page.getByRole('row').filter({hasText:product});await expect(row).toHaveCount(1);await expect(row.locator('td.ok')).toHaveText(expected);
  }
 }finally{await context.close();}
});

 test('XLBV saved detail parity in worker and manager approved views',async({browser})=>{
 const c=await phoneContext(browser),d=await browser.newContext();try{const w=await c.newPage();await loginWorker(w,'E2E-DASH');await w.goto(route('/worker/history'));const row=w.getByRole('row').filter({hasText:'UI-VALID'});await row.getByRole('button',{name:'Chi tiết'}).click();const card=w.getByTestId('xlbv-saved-kpi');await expect(card).toContainText('93');await expect(card.getByText('TT định mức').locator('..').locator('strong')).toHaveText('—');const id=hashPath(w).split('/').pop();expect(Number(id)).toBeGreaterThan(0);const m=await d.newPage();await loginManagement(m,{code:'e2e-dash-manager',password:ACCOUNTS.manager.password},/^\/manager/);await m.goto(route('/manager/report/'+id+'?source=approved'));await expect(m.getByTestId('xlbv-saved-kpi')).toContainText('93');await expect(m.getByTestId('xlbv-saved-kpi').getByText('% năng suất').locator('..').locator('strong')).toHaveText('—');}finally{await c.close();await d.close();}
});

test('Task14 Worker home real browser loading error retry and responsive accessible KPI', async({browser})=>{
 const context=await phoneContext(browser);
 try{
  const page=await context.newPage();
  await loginWorker(page,'E2E-ALL');
  await page.goto(route('/worker/history'));
  const endpoint=(url:URL)=>url.pathname==='/api/production-temp/my';
  let release!:()=>void;
  let entered!:()=>void;
  const blocked=new Promise<void>(resolve=>{release=resolve;});
  const requested=new Promise<void>(resolve=>{entered=resolve;});
  let failures=0, successes=0, allowRecovery=false;
  await page.route(endpoint,async intercepted=>{
   if(!allowRecovery){
    failures++;
    entered();
    await blocked;
    await intercepted.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Synthetic temporary failure'})});
   }else{
    successes++;
    await intercepted.continue();
   }
  });
  await page.goto(route('/worker'));
  await requested;
  const metrics=page.locator('.worker-home-metrics');
  await expect(metrics).toHaveAttribute('aria-busy','true');
  await expect(metrics.locator('strong')).toHaveText(['—','—','—','—']);
  const failed=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/production-temp/my'&&r.status()===503);
  release();await failed;
  await expect(page.locator('.worker-home-report-list').getByRole('alert')).toContainText('Không thể tải lịch sử báo cáo');
  await expect(metrics).toHaveAttribute('aria-busy','false');
  expect(failures).toBeGreaterThan(0);
  await expect(metrics.locator('strong')).toHaveText(['—','—','—','—']);
  const retry=page.getByRole('button',{name:'Thử lại',exact:true});
  await retry.focus();await expect(retry).toBeFocused();
  const recovered=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/production-temp/my'&&r.status()===200);
  allowRecovery=true;
  await retry.press('Enter');await recovered;
  await expect(metrics).toHaveAttribute('aria-busy','false');
  await expect(page.locator('.worker-home-report-list').getByRole('alert')).toHaveCount(0);
  expect(successes).toBe(1);
  for(const size of [{width:390,height:844},{width:1440,height:900}]){
   await page.setViewportSize(size);
   await expect(metrics).toBeVisible();
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBeTruthy();
  }
  console.log('TASK14_WORKER_HOME_BROWSER_RECOVERY_PASS');
 }finally{await context.close();}
});

test('GC shared machine: two browser workers and manager link and approve one physical event',async({browser,request})=>{
 test.setTimeout(180000);
 const contexts=await Promise.all([phoneContext(browser),phoneContext(browser),browser.newContext({viewport:{width:1440,height:900}})]);
 try{
  const ids:number[]=[];let date='';
  for(const [index,code] of ['E2E-SHARED-A','E2E-SHARED-B'].entries()){
   const worker=await contexts[index].newPage();
   await loginWorker(worker,code);await worker.goto(route('/worker/process/gc'));
   await worker.getByRole('button',{name:'Cắt',exact:true}).click();
   await worker.selectOption('#workerWorkDate',{index:1});date=await worker.locator('#workerWorkDate').inputValue();
   await worker.locator('input[name=shift]').first().check({force:true});
   for(const [selector,value] of [['#machineNo-0','C5'],['#machineProduct-0','E2ESHARED']]){
    await worker.locator(selector).fill(value);
    await worker.locator('.autocomplete-menu .autocomplete-option-main').filter({hasText:new RegExp('^'+value+'$')}).click();
   }
   await worker.locator('[data-machine-time-part="hours"]').first().fill(String(index+3));
   await worker.locator('.machine-quantity-ok input').first().fill('100');
   await worker.locator('#gc-worker-total-hours').fill(String(index+3));
   await worker.locator('#gc-worker-deduction-hours').fill(index===0?'0.5':'1');
   const pending=worker.waitForResponse(r=>/^\/api\/production-temp\/?$/.test(new URL(r.url()).pathname)&&r.request().method()==='POST',{timeout:20000});
   await worker.getByRole('button',{name:'Nộp dữ liệu'}).click();
   const result=await pending;expect(result.status(),await result.text()).toBe(201);ids.push(Number((await result.json()).id));
  }
  const manager=await contexts[2].newPage();await loginManagement(manager,{code:'e2e-gc-life-manager',password:ACCOUNTS.manager.password},/^\/manager/);
  let eventId=0;const approvedIds:number[]=[];
  for(const [index,id] of ids.entries()){
   await manager.goto(route('/manager/reports'));await manager.getByRole('button',{name:'Tháng này'}).click();
   await manager.getByRole('row').filter({has:manager.getByRole('checkbox',{name:'Chọn báo cáo '+id,exact:true})}).click();
   const panel=manager.getByRole('complementary',{name:'Chi tiết báo cáo #'+id});
   const card=panel.locator('.machine-event-card');
   if(index===0){
    await card.getByLabel('Machine hours').fill('8');await card.getByLabel('Khấu trừ vật lý (giờ)').fill('0');
    const creating=manager.waitForResponse(r=>r.url().endsWith('/api/machine-production-events')&&r.request().method()==='POST');
    await card.getByRole('button',{name:'Tạo event từ dòng này'}).click();
    const created=await creating;expect(created.status(),await created.text()).toBe(201);eventId=Number((await created.json()).data.id);
    const approving=manager.waitForResponse(r=>r.url().endsWith('/machine-production-events/'+eventId+'/approve'));
    await card.getByRole('button',{name:'Duyệt event',exact:true}).click();expect((await approving).status()).toBe(200);
   }else{
    await card.getByLabel('Existing event ID').fill(String(eventId));
    const linking=manager.waitForResponse(r=>r.url().endsWith('/'+eventId+'/link-participants'));
    await card.getByRole('button',{name:'Liên kết event có sẵn'}).click();expect((await linking).status()).toBe(200);
   }
   const approving=manager.waitForResponse(r=>r.url().endsWith('/api/production-temp/approve-selected'));
   await panel.getByRole('button',{name:'Duyệt báo cáo',exact:true}).click();
   const approved=await approving;expect(approved.status(),await approved.text()).toBe(200);approvedIds.push(Number((await approved.json()).data.approved_ids[0]));
  }
  const headers={Authorization:'Bearer '+await currentUiToken(manager)};
  for(const [index,id] of approvedIds.entries()){
   const response=await request.get(API+'/api/production/'+id,{headers});expect(response.status()).toBe(200);
   const row=(await response.json()).data;
   expect(Number(row.training_percent_snapshot)).toBe(index===0?100:50);
   expect(Number(row.machine_lines[0].machine_event_id)).toBe(eventId);
   expect(Number(row.machine_lines[0].machine_time_hours)).toBe(index+3);
  }
  const event=await request.get(API+'/api/machine-production-events/'+eventId,{headers});expect(event.status()).toBe(200);
  const physical=(await event.json()).data;expect(Number(physical.machine_time_hours)).toBe(8);expect(physical.physical_deduction_hours).not.toBeNull();expect(Number(physical.physical_deduction_hours)).toBe(0);
 }finally{await Promise.all(contexts.map(c=>c.close()));}
});
)});
    await expect(option, 'Shared GC catalogue option '+value).toBeVisible();
    await option.click();
    }
    await loginWorker(worker,workerCode);
    await worker.goto(route('/worker/process/'+slug));
    if(code==='GC') {
      await worker.getByRole('button',{name:'Lồng',exact:true}).click();
      await worker.getByRole('button',{name:'Tay',exact:true}).click();
    }
    await worker.selectOption('#workerWorkDate',{index:1});
    await worker.locator('input[name=shift]').first().check({force:true});
    if(machine){
      await choose('#machineNo-0','E2ELIFEM'+code);
      if(code==='CAN') await worker.getByPlaceholder('Nhập mã nguyên liệu').fill('SYNTH-MATERIAL');
    }
    await choose(productSelector,product);
    await worker.locator(machine?'[data-machine-time-part="hours"]':'.worker-time-part input').first().fill('2');
    await test.step('Complete required process-specific fields', async () => {
      if(code==='EP') await worker.locator('.machine-quantity-ng input').fill('0');
      if(code==='CAN'||code==='EP'){
        await expect(worker.locator('[data-machine-time-part="hours"]').first()).toHaveValue('2');
        await expect(worker.locator('[data-machine-time-part="minutes"]').first()).toBeVisible();
      }
      await worker.locator(quantitySelector).fill(String(initialOk));
      await worker.locator(quantitySelector).blur();
    });
    if(code==='CAN') await test.step('CAN rejects invalid browser inputs before any create request',async()=>{
      const hours=worker.locator('[data-machine-time-part="hours"]').first();
      const ok=worker.locator(quantitySelector), error=worker.locator('.worker-submit-validation-error');
      let posts=0;
      const observe=(r:import('@playwright/test').Request)=>{if(/^\/api\/production-temp\/?$/.test(new URL(r.url()).pathname)&&r.method()==='POST')posts++;};
      worker.on('request',observe);
      const reject=async(pattern:RegExp)=>{
        const before=posts;
        await worker.getByRole('button',{name:'Nộp dữ liệu'}).click();
        await expect(error).toBeVisible();
        await expect(error).toContainText(pattern);
        expect(posts).toBe(before);
      };
      try{
        await hours.fill('0');
        await reject(/thời gian thực tế phải lớn hơn 0/i);
        await hours.fill('2');
        await ok.fill('-1');
        await reject(/kg không âm/);
        // Freeze the old delayed-focus window: a correction must not be
        // interrupted by a callback belonging to the previous rejection.
        await worker.clock.install();
        await ok.fill('12.345');
        await reject(/hai chữ số thập phân/);
        await expect(ok).toBeFocused();
        await ok.fill(String(initialOk));
        const ng=worker.locator('.machine-quantity-ng input');
        await ng.fill('0.15');
        await worker.clock.runFor(40);
        await expect(ng).toBeFocused();
        await expect(ok).toHaveValue('12.35');
        await expect(ng).toHaveValue('0.15');
        await ng.blur();
        await reject(/tổng chi tiết lỗi/);
        await ng.fill('0');
        await ng.blur();
        const deductions=worker.locator('.machine-worker-deduction-box');
        await deductions.locator('button.worker-dropdown-title').click();
        const option=deductions.locator('input[type=checkbox]').first();
        await option.check();
        const minutes=worker.locator('.machine-worker-deduction-detail-grid input.worker-deduction-input').first();
        await minutes.fill('30');
        await hours.fill('12');
        await expect(hours).toHaveValue('2');
        expect(posts).toBe(0);
        await hours.fill('13');
        await expect(hours).toHaveValue('2');
        expect(posts).toBe(0);
        await option.uncheck();
        await deductions.locator('button.worker-dropdown-title').click();
        expect(posts).toBe(0);
      }finally{worker.off('request',observe);}
    });
    if(code==='EP') await test.step('EP rejects invalid input without creating a report',async()=>{
      const ok=worker.locator(quantitySelector),ng=worker.locator('.machine-quantity-ng input');
      const hours=worker.locator('[data-machine-time-part="hours"]').first();
      const error=worker.locator('.worker-submit-validation-error');
      let posts=0;
      const observe=(r:import('@playwright/test').Request)=>{if(/^\/api\/production-temp\/?$/.test(new URL(r.url()).pathname)&&r.method()==='POST')posts++;};
      worker.on('request',observe);
      const reject=async(pattern:RegExp)=>{
        const before=posts;
        await worker.getByRole('button',{name:'Nộp dữ liệu'}).click();
        await expect(error).toBeVisible();
        await expect(error).toContainText(pattern);
        expect(posts).toBe(before);
      };
      try{
        await hours.fill('0');
        await expect(hours).toHaveValue('0');
        await reject(/thời gian thực tế phải lớn hơn 0/i);
        await hours.fill('2');
        // Integer input must never retain a decimal value. The UI rejects
        // non-digit characters before the production validator sees them.
        await ok.fill('12.5');
        await expect(ok).not.toHaveValue('12.5');
        expect(posts).toBe(0);
        await ok.fill(String(initialOk));await ok.blur();
        await ng.fill('1');await ng.blur();await reject(/tổng chi tiết lỗi/);
        await ng.fill('0');await ng.blur();
        const deductions=worker.locator('.machine-worker-deduction-box');
        await deductions.locator('button.worker-dropdown-title').click();
        const option=deductions.locator('input[type=checkbox]').first();
        await option.check();
        await worker.locator('.machine-worker-deduction-detail-grid input.worker-deduction-input').first().fill('30');
        await hours.fill('12');
        await expect(hours).toHaveValue('2');
        expect(posts).toBe(0);
        await hours.fill('13');
        await expect(hours).toHaveValue('2');
        expect(posts).toBe(0);
        await option.uncheck();await deductions.locator('button.worker-dropdown-title').click();
        expect(posts).toBe(0);
      }finally{worker.off('request',observe);}
    });
    const created=await test.step('Submit valid report and verify HTTP response', async () => {
      const submit=worker.waitForResponse(r=>['/api/production-temp','/api/production-temp/'].includes(new URL(r.url()).pathname)&&r.request().method()==='POST',{timeout:20000});
      try {
        await worker.getByRole('button',{name:'Nộp dữ liệu'}).click();
        return await submit;
      } catch(error) {
        await submit.catch(()=>undefined);
        console.log('LIFECYCLE_SUBMIT_DIAGNOSTIC',JSON.stringify({code,route:hashPath(worker),formText:await worker.locator('main').innerText().catch(()=>''),invalid:await worker.locator('input:invalid').evaluateAll(inputs=>inputs.map(input=>({id:input.id,message:(input as HTMLInputElement).validationMessage}))).catch(()=>[])}));
        throw error;
      }
    });
    expect(created.status(),await created.text()).toBe(201);
    if(code==='CAN'||code==='EP'){
      const sent=created.request().postDataJSON();
      const line=sent.machine_lines[0];
      expect(Number(line.machine_time_hours)).toBe(2);
      expect(line.participation_start_at ?? null).toBeNull();
      expect(line.participation_end_at ?? null).toBeNull();
    }
    const id=Number((await created.json()).id);expect(id).toBeGreaterThan(0);
    const wh={Authorization:'Bearer '+await currentUiToken(worker)};
    const read=async(url:string,headers:Record<string,string>)=>{const res=await request.get(API+url,{headers});expect(res.status(),await res.text()).toBe(200);return (await res.json()).data;};
    const temp='/api/production-temp/'+id;
    const initial=await read(temp,wh);expect(initial.status).toBe('pending');expect(Number(initial.tt_ok)).toBe(initialOk);if(machine){expect(initial.machine_lines).toHaveLength(1);expect(Number(initial.machine_lines[0].ok_quantity)).toBe(initialOk);expect(initial.machine_lines[0].machine_code).toBe('E2ELIFEM'+code);}expect(Number(initial.standard_output)).toBe(100);
    await worker.goto(route('/worker/history/'+id+'/edit'));
    if(code==='EP'){
      await expect(worker.locator('[data-machine-time-part="hours"]').first()).toHaveValue('2');
    }
    const quantity=worker.locator(quantitySelector);await expect(quantity).toHaveValue(String(initialOk));await quantity.fill(String(editedOk));await quantity.blur();
    const save=worker.waitForResponse(r=>new URL(r.url()).pathname===temp&&r.request().method()==='PUT');await worker.getByRole('button',{name:'Lưu thay đổi'}).click();
    const saved=await save;expect(saved.status(),await saved.text()).toBe(200);expect(saved.request().postDataJSON().expected_updated_at).toBeTruthy();expect(Number((await read(temp,wh)).tt_ok)).toBe(editedOk);
    if(code==='GC'){expect(Number(initial.training_percent_snapshot)).toBe(50);expect(Number(initial.standard_version_id)).toBeGreaterThan(0);expect(initial.machine_lines||[]).toHaveLength(0);expect(Number(initial.actual_time)).toBe(2);}
    await loginManagement(manager,{code:code==='GC'?'e2e-gc-life-manager':'e2e-life-manager',password:ACCOUNTS.manager.password},new RegExp('^/manager'));
    await manager.goto(route('/manager/reports'));await manager.getByRole('button',{name:'Tháng này'}).click();
    const row=manager.getByRole('row').filter({has:manager.getByRole('checkbox',{name:'Chọn báo cáo '+id,exact:true})});await expect(row).toContainText(workerCode);await row.click();
    const panel=manager.getByRole('complementary',{name:'Chi tiết báo cáo #'+id});
    const approval=manager.waitForResponse(r=>r.url().endsWith('/api/production-temp/approve-selected'));await panel.getByRole('button',{name:'Duyệt báo cáo',exact:true}).click();
    const approved=await approval;expect(approved.status(),await approved.text()).toBe(200);const approvedId=Number((await approved.json()).data.approved_ids[0]);expect(approvedId).toBeGreaterThan(0);
    const mh={Authorization:'Bearer '+await currentUiToken(manager)}, url='/api/production/'+approvedId;
    const before=await read(url,mh);expect(before.status).toBe('approved');expect(Number(before.tt_ok)).toBe(editedOk);
    // A different worker must not read or mutate this report, even with process assignment.
    const outsider=await browser.newContext();
    try {
      const outsiderPage=await outsider.newPage();
      await loginWorker(outsiderPage,'E2E-ALL');
      const outsiderHeaders={Authorization:'Bearer '+await currentUiToken(outsiderPage)};
      const forbidden=await request.get(API+url,{headers:outsiderHeaders});
      expect([403,404]).toContain(forbidden.status());
      const forbiddenEdit=await request.put(API+url,{headers:outsiderHeaders,data:{note:'Unauthorized edit',reason:'E2E ownership boundary',expected_updated_at:before.updated_at}});
      expect([403,404]).toContain(forbiddenEdit.status());
      const unchanged=await read(url,mh);
      expect(unchanged.updated_at).toBe(before.updated_at);
      expect(unchanged.note).toBe(before.note);
    } finally { await outsider.close(); }
    // Use actual API concurrency for the race; never simulate a successful write.
    const change=await request.put(API+url,{headers:mh,data:{note:'Browser lifecycle baseline',reason:'Synthetic E2E edit',expected_updated_at:before.updated_at}});expect(change.status(),await change.text()).toBe(200);const version=Number((await change.json()).version);expect(version).toBeGreaterThan(0);
    const baseline=await read(url,mh);
    const race=await Promise.all(['A','B'].map(note=>request.put(API+url,{headers:mh,data:{note:'Concurrent '+note,reason:'Synthetic E2E race',expected_updated_at:baseline.updated_at}})));
    expect(race.map(r=>r.status()).sort()).toEqual([200,409]);const winner=await read(url,mh);expect(winner.note).toBe(race[0].status()===200?'Concurrent A':'Concurrent B');
    const restore=await request.post(API+url+'/versions/'+version+'/restore',{headers:mh,data:{expected_updated_at:winner.updated_at,reason:'Synthetic E2E restore'}});expect(restore.status(),await restore.text()).toBe(200);
    const final=await read(url,mh);expect(final.note).toBe('Browser lifecycle baseline');expect(Number(final.tt_ok)).toBe(editedOk);if(machine){expect(final.machine_lines).toHaveLength(1);expect(Number(final.machine_lines[0].ok_quantity)).toBe(editedOk);expect(final.machine_lines[0].machine_code).toBe('E2ELIFEM'+code);}expect(Number(final.standard_output)).toBe(100);
    if(code==='GC'){
      expect(Number(final.training_percent_snapshot)).toBe(50);
      expect(Number(final.standard_version_id)).toBe(Number(initial.standard_version_id));
      expect(Number(final.actual_time)).toBe(2);
      expect(Number(final.actual_output)).toBe(editedOk);
      expect(final.machine_lines||[]).toHaveLength(0);
      const adminContext=await browser.newContext();
      try {
        const admin=await adminContext.newPage();
        await loginManagement(admin,ACCOUNTS.admin,new RegExp('^/admin'));
        const ah={Authorization:'Bearer '+await currentUiToken(admin)};
        const day=String(final.work_date).slice(0,10);
        const response=await request.get(API+'/api/reports/export-excel/company-data',{headers:ah,params:{date:day,process_codes:'GC',fresh:1}});
        expect(response.status(),await response.text()).toBe(200);
        const exported=(await response.json()).data.processes.GC.reports.find((x:any)=>Number(x.id)===approvedId);
        expect(exported).toBeTruthy();expect(Number(exported.tt_ok)).toBe(editedOk);expect(Number(exported.standard_output)).toBe(100);
      }finally{await adminContext.close();}
      console.log('TASK17_GC_MANUAL_LIFECYCLE_EXPORT_API_PASS');
    }
    await manager.goto(route('/manager/approved'));await manager.getByRole('button',{name:'Tháng này'}).click();await expect(manager.locator('main')).toContainText(workerCode);
    if(code==='CAN'||code==='EP') await test.step('Dashboard renders actual API accounting',async()=>{
      const isSummary=(r:import('@playwright/test').Response)=>new URL(r.url()).pathname==='/api/dashboard/summary'&&r.request().method()==='GET';
      const first=manager.waitForResponse(isSummary);
      await manager.goto(route('/manager'));
      expect((await first).status()).toBe(200);
      await expect(manager.getByLabel('Chọn khoảng thời gian')).toBeVisible();
      const summary=manager.waitForResponse(r=>isSummary(r)&&new URL(r.url()).searchParams.get('from')?.endsWith('-01')===true);
      await manager.getByLabel('Chọn khoảng thời gian').selectOption('thisMonth');
      const response=await summary;
      expect(response.status()).toBe(200);
      const data=(await response.json()).data;
      // Mixed-process summary deliberately returns null for unavailable totals.
      // Assert the actual UI null contract, then check CAN alone independently.
      const fmt=(n:unknown)=>n==null?'—':new Intl.NumberFormat('vi-VN',{maximumFractionDigits:2}).format(Number(n));
      const cards=manager.locator('.dashboard-kpi-card');
      for(const [label,value] of [['Sản lượng OK',data.total_ok],['Sản lượng NG',data.total_ng],['Tổng giờ công',data.worker_performance.actual_worker_hours]] as const){
        await expect(cards.filter({hasText:label}).locator('strong')).toContainText(fmt(value));
      }
      const total=data.total_ok==null||data.total_ng==null?null:Number(data.total_ok)+Number(data.total_ng);
      await expect(manager.locator('.dashboard-daily-summary')).toContainText('Tổng sản lượng: '+fmt(total));
      const processId=Number(final.process_id);expect(processId).toBeGreaterThan(0);
      const day=String(final.work_date).slice(0,10);
      const scoped=await request.get(API+'/api/dashboard/summary',{headers:mh,params:{from:day,to:day,process_id:processId}});
      expect(scoped.status()).toBe(200);
      const can=(await scoped.json()).data;
      const workerRow=can.worker_summary.find((x:any)=>Number(x.worker_id)===Number(final.worker_id));
      expect(workerRow).toBeTruthy();
      expect(Number(workerRow.actual_output)).toBe(editedOk);
      expect(Number(workerRow.planned_output)).toBe(Number(final.standard_output)*Number(final.actual_time));
      expect(Number(workerRow.worker_hours)).toBe(Number(final.actual_time));
      expect(Number(can.total_ok)).toBeGreaterThanOrEqual(editedOk);
      expect(Number(can.machine_performance.total_machine_hours)).toBeGreaterThanOrEqual(Number(final.machine_lines[0].machine_time_hours));
      const detailResponse=manager.waitForResponse(r=>isSummary(r)&&new URL(r.url()).searchParams.get('process_id')===String(processId));
      await manager.goto(route('/manager/processes/'+processId));
      const detail=await detailResponse;expect(detail.status()).toBe(200);
      const k=(await detail.json()).data;
      const unit=code==='CAN'?'kg':'sp';
      const group=manager.getByRole('region',{name:code==='CAN'?'KPI Cán':'KPI Ép'});
      expect(k.deduction_hours).not.toBeNull();
      expect(k.machine_performance.maximum_output).toBeGreaterThan(0);
      const expected=[['KQSX',fmt(Number(k.total_ok)+Number(k.total_ng))+' '+unit],['OK / NG',fmt(k.total_ok)+' / '+fmt(k.total_ng)+' '+unit],['Định mức kế hoạch',fmt(k.plan_summary.find((x:any)=>Number(x.process_id)===processId).planned_quantity)+' '+unit],['Hiệu suất máy',fmt(k.machine_performance.counted_output/k.machine_performance.maximum_output*100)+'%'],['Giờ máy',fmt(k.machine_performance.total_machine_hours)+' giờ'],['Giờ công',fmt(k.worker_performance.actual_worker_hours)+' giờ'],['Khấu trừ',fmt(k.deduction_hours)+' giờ']];
      await expect(group).toBeVisible();
      await expect(group.locator('article')).toHaveCount(expected.length);
      // Playwright filter.has is evaluated relative to each article.
      // A region-prefixed inner locator searches for a nested region that does not exist.
      for(const [label,value] of expected){
        const card=group.locator('article').filter({has:manager.getByText(label,{exact:true})});
        await expect(card).toHaveCount(1);
        await expect(card.locator('strong')).toHaveText(value);
      }

    });
   }finally{await mobile.close();await desktop.close();}
  });
 }
});


test('MAI: repeated machine/product runs retain child identity through browser lifecycle', async ({ browser, request }) => {
  test.setTimeout(180000);
  const mobile = await phoneContext(browser);
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const worker = await mobile.newPage();
    const manager = await desktop.newPage();
    const runs = [
      { machine: 'E2EMA', product: 'E2EMX', rate: 100, ok: 40 },
      { machine: 'E2EMA', product: 'E2EMY', rate: 120, ok: 50 },
      { machine: 'E2EMA', product: 'E2EMX', rate: 100, ok: 30 },
      { machine: 'E2EMB', product: 'E2EMY', rate: 120, ok: 60 },
    ];
    await loginWorker(worker, 'E2E-LIFE-MAI');
    await worker.goto(route('/worker/process/mai'));
    await expect(worker.locator('#machineNo-0')).toBeEnabled({ timeout: 20000 });
    await worker.selectOption('#workerWorkDate', { index: 1 });
    const date = await worker.locator('#workerWorkDate').inputValue();
    await worker.locator('input[name=shift]').first().check({ force: true });
    await worker.locator('.worker-machine-count select').selectOption('4');
    await expect(worker.locator('.machine-line')).toHaveCount(4);
    async function choose(selector: string, value: string) {
      const input = worker.locator(selector);
      await expect(input).toBeEnabled();
      await input.fill(value);
      await worker.locator('.autocomplete-menu .autocomplete-option-main').filter({ hasText: new RegExp('^' + value + '$') }).click();
    }
    for (const [index, run] of runs.entries()) {
      await choose('#machineNo-' + index, run.machine);
      await choose('#machineProduct-' + index, run.product);
      const card = worker.locator('.machine-line').nth(index);
      await card.locator('[data-machine-time-part="hours"]').fill('1');
      await card.locator('.machine-quantity-ok input').fill(String(run.ok));
    }
    // Advance browser timers across the create-page success redirect after
    // navigating to the persisted child. API requests remain real.
    await worker.clock.install();
    const submission = worker.waitForResponse(r => /^\/api\/production-temp\/?$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST');
    await worker.getByRole('button', { name: 'Nộp dữ liệu' }).click();
    const created = await submission;
    expect(created.status(), await created.text()).toBe(201);
    const body = await created.json();
    const ids: number[] = body.ids.map(Number);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect(ids.every(id => Number.isSafeInteger(id) && id > 0)).toBe(true);
    expect(created.request().postDataJSON().machine_lines).toHaveLength(4);
    const wh = { Authorization: 'Bearer ' + await currentUiToken(worker) };
    async function get(url: string, headers: Record<string, string>) {
      const response = await request.get(API + url, { headers });
      expect(response.status(), await response.text()).toBe(200);
      return response.json();
    }
    const read = async (url: string, headers: Record<string, string>) => (await get(url, headers)).data;
    function checkRun(row: any, run: typeof runs[number], ok: number) {
      expect(Number(row.tt_ok)).toBe(ok);
      expect(Number(row.tt_ng)).toBe(0);
      expect(Number(row.actual_output)).toBe(ok);
      expect(Number(row.standard_output)).toBe(run.rate);
      expect(Number(row.training_percent_snapshot)).toBe(50);
      expect(Number(row.actual_time)).toBe(1);
      expect(row.machine_lines).toHaveLength(1);
      const line = row.machine_lines[0];
      expect(line.machine_code).toBe(run.machine);
      expect(line.product_code).toBe(run.product);
      expect(Number(line.ok_quantity)).toBe(ok);
      expect(Number(line.standard_output)).toBe(run.rate);
      expect(Number(line.standard_version_id)).toBeGreaterThan(0);
      return line;
    }
    const pending = await Promise.all(ids.map(id => read('/api/production-temp/' + id, wh)));
    const originalLines = pending.map((row, index) => {
      expect(row.status).toBe('pending');
      expect(Number(row.id)).toBe(ids[index]);
      return checkRun(row, runs[index], runs[index].ok);
    });
    expect(new Set(originalLines.map(line => Number(line.id))).size).toBe(4);
    expect(Number(originalLines[0].standard_version_id)).toBe(Number(originalLines[2].standard_version_id));

    // Edit only the second occurrence of the same machine/product, not its sibling.
    const target = ids[2];
    const temp = '/api/production-temp/' + target;
    const editPath = '/worker/history/' + target + '/edit';
    await worker.goto(route(editPath));
    await worker.clock.runFor(1000);
    await expect.poll(() => hashPath(worker)).toBe(editPath);
    const lineId = Number(originalLines[2].id);
    expect(Number.isSafeInteger(lineId) && lineId > 0).toBe(true);
    const targetLine = worker.locator(`.machine-line[data-machine-line-id="${lineId}"]`);
    await expect(targetLine).toHaveCount(1);
    await expect(worker.locator('.machine-line[data-machine-line-id="' + Number(originalLines[0].id) + '"]')).toHaveCount(0);
    const quantity = targetLine.locator('.machine-quantity-ok input');
    await expect(quantity).toHaveCount(1);
    await expect(quantity).toHaveValue('30');
    await quantity.fill('35');
    await quantity.blur();
    const saving = worker.waitForResponse(r => new URL(r.url()).pathname === temp && r.request().method() === 'PUT');
    await worker.getByRole('button', { name: 'Lưu thay đổi' }).click();
    const saved = await saving;
    expect(saved.status(), await saved.text()).toBe(200);
    expect(saved.request().postDataJSON().expected_updated_at).toBeTruthy();
    for (const [index, id] of ids.entries()) {
      const row = await read('/api/production-temp/' + id, wh);
      expect(Number(row.id)).toBe(id);
      expect(row.status).toBe('pending');
      const line = checkRun(row, runs[index], index === 2 ? 35 : runs[index].ok);
      expect(Number(line.standard_version_id)).toBe(Number(originalLines[index].standard_version_id));
    }

    await loginManagement(manager, { code: 'e2e-mai-manager', password: ACCOUNTS.manager.password }, /^\/manager/);
    const mh = { Authorization: 'Bearer ' + await currentUiToken(manager) };
    const approvedIds: number[] = [];
    for (const id of ids) {
      await manager.goto(route('/manager/reports'));
      await manager.getByRole('button', { name: 'Tháng này' }).click();
      const row = manager.getByRole('row').filter({ has: manager.getByRole('checkbox', { name: 'Chọn báo cáo ' + id, exact: true }) });
      await expect(row).toContainText('E2E-LIFE-MAI');
      await row.click();
      const panel = manager.getByRole('complementary', { name: 'Chi tiết báo cáo #' + id });
      const approving = manager.waitForResponse(r => r.url().endsWith('/api/production-temp/approve-selected'));
      await panel.getByRole('button', { name: 'Duyệt báo cáo', exact: true }).click();
      const approved = await approving;
      expect(approved.status(), await approved.text()).toBe(200);
      const result = await approved.json();
      expect(result.data.approved_ids).toHaveLength(1);
      approvedIds.push(Number(result.data.approved_ids[0]));
    }
    expect(new Set(approvedIds).size).toBe(4);
    const approvedRows = await Promise.all(approvedIds.map(id => read('/api/production/' + id, mh)));
    const approvedLines = approvedRows.map((row, index) => {
      expect(row.status).toBe('approved');
      expect(Number(row.source_temp_id)).toBe(ids[index]);
      const line = checkRun(row, runs[index], index === 2 ? 35 : runs[index].ok);
      expect(Number(line.standard_version_id)).toBe(Number(originalLines[index].standard_version_id));
      return line;
    });

    const url = '/api/production/' + approvedIds[2];
    await manager.goto(route('/manager/report/' + approvedIds[2] + '/edit?source=approved'));
    const editor = manager.getByTestId('approved-mai-do-quantity-editor');
    await expect(editor).toBeVisible();
    await expect(editor.locator('#approved-ok-0')).toHaveValue('35');
    await editor.locator('#approved-ok-0').fill('36');
    await manager.locator('#approved-change-reason').fill('Synthetic MAI quantity correction');
    const editing = manager.waitForResponse(r => new URL(r.url()).pathname === url && r.request().method() === 'PUT');
    await manager.getByRole('button', { name: 'Lưu thay đổi' }).click();
    const edited = await editing;
    expect(edited.status(), await edited.text()).toBe(200);
    const version = Number((await edited.json()).version);
    expect(version).toBeGreaterThan(0);
    const baseline = await read(url, mh);
    expect(Number(checkRun(baseline, runs[2], 36).id)).toBe(Number(approvedLines[2].id));
    const race = await Promise.all([37, 38].map(ok => request.put(API + url, { headers: mh, data: {
      reason: 'Synthetic MAI concurrent edit', expected_updated_at: baseline.updated_at,
      machine_lines: [{ id: Number(approvedLines[2].id), ok_quantity: ok, ng_quantity: 0, actual_quantity: ok, defects: [] }],
    } })));
    expect(race.map(r => r.status()).sort()).toEqual([200, 409]);
    const winner = await read(url, mh);
    expect(Number(checkRun(winner, runs[2], race[0].status() === 200 ? 37 : 38).id)).toBe(Number(approvedLines[2].id));
    const restoring = await request.post(API + url + '/versions/' + version + '/restore', { headers: mh, data: {
      expected_updated_at: winner.updated_at, reason: 'Synthetic MAI restore',
    } });
    expect(restoring.status(), await restoring.text()).toBe(200);
    for (const [index, id] of approvedIds.entries()) {
      const row = await read('/api/production/' + id, mh);
      expect(Number(row.source_temp_id)).toBe(ids[index]);
      const line = checkRun(row, runs[index], index === 2 ? 36 : runs[index].ok);
      expect(Number(line.standard_version_id)).toBe(Number(originalLines[index].standard_version_id));
    }

    const summary = await get('/api/production/?date_from=' + date + '&date_to=' + date + '&monthly_worker_summary=1', mh);
    const workerId = Number(approvedRows[0].worker_id);
    const monthly = summary.mai_do_monthly_summary.find((row: any) => Number(row.worker_id) === workerId && row.process_code === 'MAI');
    expect(monthly).toBeTruthy();
    expect(monthly.report_count).toBe(4);
    expect(monthly.actual_output).toBe(186);
    expect(monthly.planned_output).toBe(220);
    const dashboard = await read('/api/dashboard/summary?from=' + date + '&to=' + date + '&process_id=' + approvedRows[0].process_id, mh);
    const workerSummary = dashboard.worker_summary.find((row: any) => Number(row.worker_id) === workerId);
    expect(workerSummary).toBeTruthy();
    expect(workerSummary.actual_output).toBe(186);
    expect(workerSummary.planned_output).toBe(220);
    expect(workerSummary.worker_hours).toBe(4);
    const admin = await desktop.newPage();
    await loginManagement(admin, ACCOUNTS.admin, /^\/admin/);
    const ah = { Authorization: 'Bearer ' + await currentUiToken(admin) };
    const exported = await read('/api/reports/export-excel/company-data?date=' + date + '&process_codes=MAI&fresh=1', ah);
    const reports = exported.processes.MAI.reports.filter((row: any) => approvedIds.includes(Number(row.id)));
    expect(reports).toHaveLength(4);
    for (const [index, id] of approvedIds.entries()) {
      const row = reports.find((item: any) => Number(item.id) === id);
      expect(row).toBeTruthy();
      expect(Number(row.tt_ok)).toBe(index === 2 ? 36 : runs[index].ok);
      expect(Number(row.standard_output)).toBe(runs[index].rate);
    }
  } finally {
    await mobile.close();
    await desktop.close();
  }
});


test('XLBV dashboard actual API renders unavailable and zero distinctly',async({browser})=>{
 const context=await browser.newContext(),page=await context.newPage();
 try{
  await loginManagement(page,{code:'e2e-dash-manager',password:ACCOUNTS.manager.password},/^\/manager/);
  const token=await currentUiToken(page);
  const header={Authorization:'Bearer '+token};
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'});
  const summary=await page.request.get(API+'/api/dashboard/summary?from='+today+'&to='+today,{headers:header});
  expect(summary.status()).toBe(200);
  const data=(await summary.json()).data;
  expect(data.worker_performance.efficiency_percent).toBeNull();
  const process=data.processes.find((p:{process_code:string})=>p.process_code==='XLBV');expect(process).toBeTruthy();
  const loaded=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/dashboard/summary')&&new URL(r.url()).searchParams.get('process_id')===String(process.id));
  await page.goto(route('/manager/processes/'+process.id));
  const response=await loaded;expect(response.status()).toBe(200);
  const d=(await response.json()).data;
  expect(d.total_ok).toBeNull();
  await expect(page.locator('.ptd-kpis').first().locator('article').nth(0).locator('strong')).toContainText('—');
  await expect(page.locator('.ptd-kpis').first().locator('article').nth(1).locator('strong')).toContainText('—');
  await expect(page.locator('.ptd-kpis').first().locator('article').nth(2).locator('strong')).toHaveText('—');
  await expect(page.locator('.ptd-donut')).toHaveCSS('background-color','rgb(229, 231, 235)');
  await page.getByRole('tab',{name:'Sản phẩm'}).click();
  const table=page.locator('.ptd-table tbody');
  await expect(table.getByRole('row').filter({hasText:'UI-ZERO'}).locator('td').nth(3)).toHaveText('0');
  await expect(table.getByRole('row').filter({hasText:'UI-VALID'}).locator('td').nth(3)).toHaveText('93');
  await expect(table.getByRole('row').filter({hasText:'UI-INVALID'}).locator('td').nth(3)).toHaveText('—');
  await page.getByLabel('Sắp xếp').selectOption('actual');
  await expect(table.getByRole('row').last()).toContainText('UI-INVALID');
  await page.getByRole('tab',{name:'Công nhân'}).click();
  const worker=table.getByRole('row').filter({hasText:'E2E-DASH'});
  await expect(worker.locator('td').nth(3)).toHaveText('—');
  await expect(worker.locator('td').nth(4)).toHaveText('—');
 }finally{await context.close();}
});


test('XLBV dashboard worker statistics preserve historical unavailable values',async({browser})=>{
 const context=await phoneContext(browser);
 try{
  const page=await context.newPage();await loginWorker(page,'E2E-DASH');
  await page.goto(route('/worker/statistics'));
  await page.getByRole('button',{name:'Tất cả',exact:true}).click();
  await expect(page.locator('.ws-kpi').filter({hasText:'Sản lượng OK'}).locator('strong')).toHaveText('—');
  await expect(page.locator('.ws-kpi').filter({hasText:'Sản lượng NG'}).locator('strong')).toHaveText('—');
  await expect(page.locator('.ws-kpi').filter({hasText:'Giờ làm'}).locator('strong')).toHaveText('12');
 }finally{await context.close();}
});
test('Dashboard shared renderer retains CAN EP SX3 saved quantities and plan contract',async({browser})=>{
 const context=await browser.newContext();
 try{
  const page=await context.newPage();await loginManagement(page,{code:'e2e-dash-manager',password:ACCOUNTS.manager.password},/^\/manager/);
  const headers={Authorization:'Bearer '+await currentUiToken(page)};
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'});
  const response=await page.request.get(API+'/api/dashboard/summary?from='+today+'&to='+today,{headers});
  expect(response.status()).toBe(200);
  const processes=(await response.json()).data.processes;
  for(const [code,product,quantity] of [['CAN','UI-CAN','0'],['EP','UI-EP','80'],['SX3','UI-SX3','20']]){
    const p=processes.find((x:{process_code:string})=>x.process_code===code);expect(p).toBeTruthy();
    const loaded=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/dashboard/summary')&&new URL(r.url()).searchParams.get('process_id')===String(p.id));
    await page.goto(route('/manager/processes/'+p.id));
    const res=await loaded;expect(res.status()).toBe(200);
    const data=(await res.json()).data;
    await page.getByRole('tab',{name:'Sản phẩm'}).click();
    const row=page.locator('.ptd-table tbody').getByRole('row').filter({hasText:product});
    const apiRow=data.product_summary.find((x:{product_code:string})=>x.product_code===product);expect(apiRow).toBeTruthy();
    expect(Number(apiRow.quantity)).toBe(Number(quantity));
    await expect(row.locator('td').nth(3)).toHaveText(quantity);
    const plan=apiRow.planned_quantity==null?'—':Number(apiRow.planned_quantity).toLocaleString('vi-VN',{maximumFractionDigits:1});
    await expect(row.locator('td').nth(2)).toHaveText(plan);
    const achievement=apiRow.planned_quantity>0? (Number(quantity)/Number(apiRow.planned_quantity)*100).toLocaleString('vi-VN',{maximumFractionDigits:1})+'%':'—';
    await expect(row.locator('td').nth(6)).toHaveText(achievement);
  }
 }finally{await context.close();}
});


test('XLBV historical quantities render distinctly in worker history',async({browser})=>{
 const context=await phoneContext(browser);
 try{
  const page=await context.newPage();await loginWorker(page,'E2E-DASH');await page.goto(route('/worker/history'));
  for(const [product,expected] of [['UI-ZERO','0'],['UI-VALID','90'],['UI-INVALID','—']]){
   const row=page.getByRole('row').filter({hasText:product});await expect(row).toHaveCount(1);await expect(row.locator('td.ok')).toHaveText(expected);
  }
 }finally{await context.close();}
});

 test('XLBV saved detail parity in worker and manager approved views',async({browser})=>{
 const c=await phoneContext(browser),d=await browser.newContext();try{const w=await c.newPage();await loginWorker(w,'E2E-DASH');await w.goto(route('/worker/history'));const row=w.getByRole('row').filter({hasText:'UI-VALID'});await row.getByRole('button',{name:'Chi tiết'}).click();const card=w.getByTestId('xlbv-saved-kpi');await expect(card).toContainText('93');await expect(card.getByText('TT định mức').locator('..').locator('strong')).toHaveText('—');const id=hashPath(w).split('/').pop();expect(Number(id)).toBeGreaterThan(0);const m=await d.newPage();await loginManagement(m,{code:'e2e-dash-manager',password:ACCOUNTS.manager.password},/^\/manager/);await m.goto(route('/manager/report/'+id+'?source=approved'));await expect(m.getByTestId('xlbv-saved-kpi')).toContainText('93');await expect(m.getByTestId('xlbv-saved-kpi').getByText('% năng suất').locator('..').locator('strong')).toHaveText('—');}finally{await c.close();await d.close();}
});

test('Task14 Worker home real browser loading error retry and responsive accessible KPI', async({browser})=>{
 const context=await phoneContext(browser);
 try{
  const page=await context.newPage();
  await loginWorker(page,'E2E-ALL');
  await page.goto(route('/worker/history'));
  const endpoint=(url:URL)=>url.pathname==='/api/production-temp/my';
  let release!:()=>void;
  let entered!:()=>void;
  const blocked=new Promise<void>(resolve=>{release=resolve;});
  const requested=new Promise<void>(resolve=>{entered=resolve;});
  let failures=0, successes=0, allowRecovery=false;
  await page.route(endpoint,async intercepted=>{
   if(!allowRecovery){
    failures++;
    entered();
    await blocked;
    await intercepted.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Synthetic temporary failure'})});
   }else{
    successes++;
    await intercepted.continue();
   }
  });
  await page.goto(route('/worker'));
  await requested;
  const metrics=page.locator('.worker-home-metrics');
  await expect(metrics).toHaveAttribute('aria-busy','true');
  await expect(metrics.locator('strong')).toHaveText(['—','—','—','—']);
  const failed=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/production-temp/my'&&r.status()===503);
  release();await failed;
  await expect(page.locator('.worker-home-report-list').getByRole('alert')).toContainText('Không thể tải lịch sử báo cáo');
  await expect(metrics).toHaveAttribute('aria-busy','false');
  expect(failures).toBeGreaterThan(0);
  await expect(metrics.locator('strong')).toHaveText(['—','—','—','—']);
  const retry=page.getByRole('button',{name:'Thử lại',exact:true});
  await retry.focus();await expect(retry).toBeFocused();
  const recovered=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/production-temp/my'&&r.status()===200);
  allowRecovery=true;
  await retry.press('Enter');await recovered;
  await expect(metrics).toHaveAttribute('aria-busy','false');
  await expect(page.locator('.worker-home-report-list').getByRole('alert')).toHaveCount(0);
  expect(successes).toBe(1);
  for(const size of [{width:390,height:844},{width:1440,height:900}]){
   await page.setViewportSize(size);
   await expect(metrics).toBeVisible();
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBeTruthy();
  }
  console.log('TASK14_WORKER_HOME_BROWSER_RECOVERY_PASS');
 }finally{await context.close();}
});

test('GC shared machine: two browser workers and manager link and approve one physical event',async({browser,request})=>{
 test.setTimeout(180000);
 const contexts=await Promise.all([phoneContext(browser),phoneContext(browser),browser.newContext({viewport:{width:1440,height:900}})]);
 try{
  const ids:number[]=[];let date='';
  for(const [index,code] of ['E2E-SHARED-A','E2E-SHARED-B'].entries()){
   const worker=await contexts[index].newPage();
   await loginWorker(worker,code);await worker.goto(route('/worker/process/gc'));
   await worker.getByRole('button',{name:'Cắt',exact:true}).click();
   await worker.selectOption('#workerWorkDate',{index:1});date=await worker.locator('#workerWorkDate').inputValue();
   await worker.locator('input[name=shift]').first().check({force:true});
   for(const [selector,value] of [['#machineNo-0','C5'],['#machineProduct-0','E2ESHARED']]){
    await worker.locator(selector).fill(value);
    await worker.locator('.autocomplete-menu .autocomplete-option-main').filter({hasText:new RegExp('^'+value+'$')}).click();
   }
   await worker.locator('[data-machine-time-part="hours"]').first().fill(String(index+3));
   await worker.locator('.machine-quantity-ok input').first().fill('100');
   await worker.locator('#gc-worker-total-hours').fill(String(index+3));
   await worker.locator('#gc-worker-deduction-hours').fill(index===0?'0.5':'1');
   const pending=worker.waitForResponse(r=>/^\/api\/production-temp\/?$/.test(new URL(r.url()).pathname)&&r.request().method()==='POST',{timeout:20000});
   await worker.getByRole('button',{name:'Nộp dữ liệu'}).click();
   const result=await pending;expect(result.status(),await result.text()).toBe(201);ids.push(Number((await result.json()).id));
  }
  const manager=await contexts[2].newPage();await loginManagement(manager,{code:'e2e-gc-life-manager',password:ACCOUNTS.manager.password},/^\/manager/);
  let eventId=0;const approvedIds:number[]=[];
  for(const [index,id] of ids.entries()){
   await manager.goto(route('/manager/reports'));await manager.getByRole('button',{name:'Tháng này'}).click();
   await manager.getByRole('row').filter({has:manager.getByRole('checkbox',{name:'Chọn báo cáo '+id,exact:true})}).click();
   const panel=manager.getByRole('complementary',{name:'Chi tiết báo cáo #'+id});
   const card=panel.locator('.machine-event-card');
   if(index===0){
    await card.getByLabel('Machine hours').fill('8');await card.getByLabel('Khấu trừ vật lý (giờ)').fill('0');
    const creating=manager.waitForResponse(r=>r.url().endsWith('/api/machine-production-events')&&r.request().method()==='POST');
    await card.getByRole('button',{name:'Tạo event từ dòng này'}).click();
    const created=await creating;expect(created.status(),await created.text()).toBe(201);eventId=Number((await created.json()).data.id);
    const approving=manager.waitForResponse(r=>r.url().endsWith('/machine-production-events/'+eventId+'/approve'));
    await card.getByRole('button',{name:'Duyệt event',exact:true}).click();expect((await approving).status()).toBe(200);
   }else{
    await card.getByLabel('Existing event ID').fill(String(eventId));
    const linking=manager.waitForResponse(r=>r.url().endsWith('/'+eventId+'/link-participants'));
    await card.getByRole('button',{name:'Liên kết event có sẵn'}).click();expect((await linking).status()).toBe(200);
   }
   const approving=manager.waitForResponse(r=>r.url().endsWith('/api/production-temp/approve-selected'));
   await panel.getByRole('button',{name:'Duyệt báo cáo',exact:true}).click();
   const approved=await approving;expect(approved.status(),await approved.text()).toBe(200);approvedIds.push(Number((await approved.json()).data.approved_ids[0]));
  }
  const headers={Authorization:'Bearer '+await currentUiToken(manager)};
  for(const [index,id] of approvedIds.entries()){
   const response=await request.get(API+'/api/production/'+id,{headers});expect(response.status()).toBe(200);
   const row=(await response.json()).data;
   expect(Number(row.training_percent_snapshot)).toBe(index===0?100:50);
   expect(Number(row.machine_lines[0].machine_event_id)).toBe(eventId);
   expect(Number(row.machine_lines[0].machine_time_hours)).toBe(index+3);
  }
  const event=await request.get(API+'/api/machine-production-events/'+eventId,{headers});expect(event.status()).toBe(200);
  const physical=(await event.json()).data;expect(Number(physical.machine_time_hours)).toBe(8);expect(physical.physical_deduction_hours).not.toBeNull();expect(Number(physical.physical_deduction_hours)).toBe(0);
 }finally{await Promise.all(contexts.map(c=>c.close()));}
});
