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
    await page.locator('#ttOk').fill('100');

    const created = page.waitForResponse((r) => new URL(r.url()).pathname.replace(/\/$/, '') === '/api/production-temp' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Nộp dữ liệu' }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    state.reportId = (await response.json()).id;
    state.workDate = response.request().postDataJSON().work_date;
    expect(state.workDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(state.reportId).toBeGreaterThan(0);
    await expect(page.getByText('Báo cáo đã được gửi chờ duyệt')).toBeVisible();
    await context.close();
  });

  test('manager rejects it with a reason', async ({ browser, request }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await loginManagement(page, ACCOUNTS.manager, /^\/manager/);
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
