import { mobileAcceptance, managementMenuAction } from './helpers';
import { test, expect } from '@playwright/test';
import { ACCOUNTS, API, apiToken, currentUiToken, hashPath, loginManagement, route } from './helpers';

// Navigation contract per role against the real app (HashRouter URLs).

test.describe('Role navigation (real browser)', () => {
  test('lead: master data opens inside /lead, without the defect catalogue', async ({ page }) => {
    await loginManagement(page, ACCOUNTS.lead, /^\/lead/);
    const menu = page.getByRole('navigation', { name: 'Điều hướng quản lý' });
    await expect(menu.getByRole('button', { name: 'Lỗi NG' })).toHaveCount(0);
    if(mobileAcceptance()){await page.locator('.management-mobile-nav').getByRole('button',{name:'Thêm'}).tap();await expect(page.locator('#management-mobile-overflow').getByRole('button',{name:/Lỗi NG/})).toHaveCount(0);await page.locator('.management-mobile-nav').getByRole('button',{name:'Thêm'}).tap();}

    await managementMenuAction(page,'lead','Máy móc');
    await expect.poll(() => hashPath(page)).toBe('/lead/master/machines');
    await expect(page.getByRole('tab')).toHaveText(['Máy', 'Sản phẩm & định mức', 'Trừ giờ']);

    await page.getByRole('tab', { name: 'Trừ giờ' }).click();
    await expect.poll(() => hashPath(page)).toBe('/lead/master/deductions');
    await expect(page.getByRole('tab', { name: 'Trừ giờ' })).toHaveAttribute('aria-selected', 'true');

    // The defect catalogue is manager/admin only; a typed URL falls back to machines.
    await page.goto(route('/lead/master/defects'));
    await expect.poll(() => hashPath(page)).toBe('/lead/master/machines');
  });

  test('lead: Excel page and approved page explain the Desktop requirement', async ({ page }) => {
    await loginManagement(page, ACCOUNTS.lead, /^\/lead/);
    await managementMenuAction(page,'lead','Xuất báo cáo Excel');
    await expect.poll(() => hashPath(page)).toBe('/lead/export');
    await expect(page.getByTestId('desktop-excel-notice')).toBeVisible();
    await page.goto(route('/lead/approved'));
    await expect(page.getByTestId('desktop-excel-notice')).toBeVisible();
  });

  test('manager: master data tabs include defects and stay under /manager', async ({ page }) => {
    await loginManagement(page, ACCOUNTS.manager, /^\/manager/);
    await managementMenuAction(page,'manager','Danh mục lỗi NG');
    await expect.poll(() => hashPath(page)).toBe('/manager/master/defects');
    await expect(page.getByRole('tab')).toHaveText(['Máy', 'Sản phẩm & định mức', 'Lỗi NG', 'Trừ giờ']);

    // The "Thống kê" menu item opens the statistics page (it used to bounce back to the dashboard).
    await managementMenuAction(page,'manager','Thống kê sản xuất');
    await expect.poll(() => hashPath(page)).toBe('/manager/statistics');
    await page.waitForTimeout(500);
    expect(hashPath(page)).toBe('/manager/statistics');
  });

  test('admin: reports/statistics/export menus exist; master tabs stay under /admin; process CRUD works', async ({ page }) => {
    await loginManagement(page, ACCOUNTS.admin, /^\/admin/);
    for (const [label, path] of [['Chờ duyệt', '/admin/reports'], ['Đã duyệt', '/admin/approved'], ['Thống kê', '/admin/statistics'], ['Xuất Excel', '/admin/export']] as const) {
      await managementMenuAction(page,'admin',label);
      await expect.poll(() => hashPath(page), label).toBe(path);
      if(mobileAcceptance()){
        const main=page.locator('.admin-content');
        const heading={'/admin/reports':'Báo cáo chờ duyệt','/admin/approved':'Báo cáo đã duyệt','/admin/statistics':'Thống kê báo cáo','/admin/export':'Xuất Excel'}[path];
        await expect(main.getByRole('heading',{name:heading,exact:true,level:1})).toBeVisible();
        if(path==='/admin/reports'||path==='/admin/approved'){
          await expect(main.getByRole('button',{name:'Làm mới danh sách',exact:true})).toBeEnabled();
          await expect(main.getByText('Đang tải báo cáo...',{exact:true})).toHaveCount(0);
          await expect(main.getByText('Đang tải cảnh báo giờ máy...',{exact:true})).toHaveCount(0);
          await expect(main.getByRole('button',{name:'Thử tải lại',exact:true})).toHaveCount(0);
          // Mobile hides the desktop header row. Verify the named list and a
          // genuine empty state or actual report row rather than hidden headers.
          const pending=path==='/admin/reports';
          const list=main.getByRole('region',{name:pending?'Bảng báo cáo chờ duyệt, có thể cuộn ngang':'Bảng báo cáo đã duyệt, có thể cuộn ngang',exact:true});
          const table=list.getByRole('table',{name:pending?'Danh sách báo cáo sản xuất chờ duyệt':'Danh sách báo cáo đã duyệt',exact:true});
          await expect(table).toBeVisible();
          const reportRow=table.locator(pending?'tbody tr[aria-selected]':'tbody tr[data-report-id]').first();
          await expect(table.getByText(pending?'Không có báo cáo chờ duyệt.':'Không có báo cáo đã duyệt.',{exact:true}).or(reportRow)).toBeVisible();
          await expect(table).toHaveAttribute('data-machine-context','ready');
          if(path==='/admin/approved')await expect(main.getByTestId('desktop-excel-notice')).toBeVisible();
        }else if(path==='/admin/statistics'){
          await expect(main.locator('.statistics-loading')).toHaveCount(0);
          await expect(main.getByRole('heading',{name:'Tổng quan chất lượng',exact:true})).toBeVisible();
          await expect(main.getByRole('button',{name:'Theo ngày',exact:true})).toBeVisible();
          await expect(main.locator('table tbody tr').first()).toBeVisible();
        }else{
          await expect(main.getByTestId('desktop-excel-notice')).toBeVisible();
          await expect(main.getByRole('heading',{name:'Cách cập nhật Excel',exact:true})).toBeVisible();
          await expect(main.getByRole('button',{name:'Đến báo cáo đã duyệt',exact:true})).toBeVisible();
        }
        await expect(main.getByRole('alert')).toHaveCount(0);
        await expect.poll(()=>hashPath(page)).toBe(path);
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
        await page.screenshot({path:test.info().outputPath('admin-mobile-'+path.split('/').pop()+'.png'),animations:'disabled'});
        console.log('TASK17_E2E04_ADMIN_RENDER_PASS',path,heading);
      }
    }

    await page.goto(route('/admin/master/machines'));
    await page.getByRole('tab', { name: 'Lỗi NG' }).click();
    await expect.poll(() => hashPath(page)).toBe('/admin/master/defects');
    await expect(page.getByRole('tab', { name: 'Lỗi NG' })).toHaveAttribute('aria-selected', 'true');

    await page.getByRole('tab', { name: 'Công đoạn' }).click();
    await expect.poll(() => hashPath(page)).toBe('/admin/master/processes');
    await expect(page.getByRole('heading', { name: 'Công đoạn', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: /Bảng dữ liệu máy móc/ })).toHaveAttribute('aria-busy', 'false');
    await page.getByRole('button', { name: 'Thêm mới', exact: true }).click();
    const code = `E2E${Date.now().toString().slice(-6)}`;
    const dialog = page.getByRole('dialog', { name: 'Thêm Công đoạn' });
    await dialog.getByLabel('Mã công đoạn').fill(code);
    await dialog.getByLabel('Tên công đoạn').fill('Công đoạn kiểm thử E2E');
    const created = page.waitForResponse((r) => r.url().endsWith('/api/admin/master/processes') && r.request().method() === 'POST');
    await dialog.getByRole('button', { name: 'Lưu', exact: true }).click();
    expect((await created).status()).toBe(201);
    await expect(page.locator('table')).toContainText(code);
  });

  test('lead: edits an approved report through the UI (route, save, new version)', async ({ page, playwright }) => {
    const request = await playwright.request.newContext();
    const managerRequest = await playwright.request.newContext();
    try {
    // Setup through the real API: a worker report approved by the manager.
    const oldWorkerToken = await apiToken(request, { username: ACCOUNTS.worker.code, access_type: 'worker' });
    const workerToken = await apiToken(request, { username: ACCOUNTS.worker.code, access_type: 'worker' });
    const managerToken = await apiToken(managerRequest, { username: ACCOUNTS.manager.code, password: ACCOUNTS.manager.password, access_type: 'management' });
    // A fresh (date, shift) per run keeps duplicate detection (409) out of the way on a reused database.
    const n = Math.floor(Date.now() / 1000);
    const shift = ['A', 'B', 'C', 'D'][n % 4];
    const day = new Date(Date.now() + 7 * 3600_000 - (2 + (Math.floor(n / 4) % 9)) * 86400_000).toISOString().slice(0, 10); // VN today-2 .. today-10
    const body = { process_id: 6, work_date: day, shift, operation_mode: 'MANUAL', product_name: '0603', total_time: 2, actual_time: 2, deduction_time: 0, standard_output: 80, tt_ok: 40, tt_ng: 0, actual_output: 40, defects: [], deductions: [], extra_data: { xlbv_mapping_v1: { version: 'xlbv-v1', classification: 'DIRECT', eligibleHours: 2 } }, client_request_id: `e2e-lead-${Date.now()}` };
    const stale = await request.post(`${API}/api/production-temp`, { headers: { Authorization: `Bearer ${oldWorkerToken}` }, data: body });
    expect(stale.status()).toBe(401);
    expect((await stale.json()).code).toBe('SESSION_REPLACED');
    const created = await request.post(`${API}/api/production-temp`, { headers: { Authorization: `Bearer ${workerToken}` }, data: body });
    expect(created.status(), await created.text()).toBe(201);
    const tempId = (await created.json()).id;
    const approved = await managerRequest.post(`${API}/api/production-temp/approve-selected`, { headers: { Authorization: `Bearer ${managerToken}` }, data: { ids: [tempId] } });
    expect(approved.status(), await approved.text()).toBe(200);
    const approvedId = (await approved.json()).data.approved_ids[0];

    await loginManagement(page, ACCOUNTS.lead, /^\/lead/);
    await page.goto(route(`/lead/report/${approvedId}?source=approved`));
    const edit = page.getByRole('button', { name: /Sửa báo cáo/ });
    await expect(edit).toBeEnabled({ timeout: 20_000 });
    await edit.click();
    await expect.poll(() => hashPath(page)).toBe(`/lead/report/${approvedId}/edit`);

    const quantityTrace: unknown[] = [];
    await page.exposeFunction('ktcCaptureEditQuantity', (detail: unknown) => { quantityTrace.push(detail); });
    await page.evaluate(() => window.addEventListener('ktc:edit-quantity-trace', event => {
      void (window as unknown as {ktcCaptureEditQuantity:(detail:unknown)=>Promise<void>}).ktcCaptureEditQuantity((event as CustomEvent).detail);
    }));
    page.on('request', req => {
      if (req.method() === 'PUT' && /\/api\/production(?:-temp)?\/\d+$/.test(new URL(req.url()).pathname)) {
        quantityTrace.push({stage:'http',ttOk:req.postDataJSON()?.tt_ok});
        console.log('EDIT_QUANTITY_TRACE', JSON.stringify(quantityTrace));
      }
    });
    const okInput = page.locator('#ttOk');
    await okInput.fill('35');
    await expect(okInput).toHaveValue('35');
    await okInput.blur();
    console.log('LEAD_EDIT_QUANTITY_TRACE', JSON.stringify(quantityTrace));
    await expect(okInput).toHaveValue('35');
    await page.getByLabel('Lý do chỉnh sửa').fill('Sửa theo đối chiếu E2E tổng hợp');
    const saved = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/production/${approvedId}` && r.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Lưu thay đổi' }).click();
    const response = await saved;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON().tt_ok).toBe(35);
    expect(response.request().postDataJSON().expected_updated_at).toBeTruthy();
    await expect.poll(() => hashPath(page)).toBe(`/lead/report/${approvedId}`);

    const leadToken = await currentUiToken(page);
    const detail = await request.get(`${API}/api/production/${approvedId}`, { headers: { Authorization: `Bearer ${leadToken}` } });
    expect(detail.status()).toBe(200);
    const persisted = (await detail.json()).data;
    expect(Number(persisted.id)).toBe(Number(approvedId));
    expect(persisted.updated_at).toBeTruthy();
    expect(Number(persisted.tt_ok)).toBe(35);
    await page.goto(route(`/lead/report/${approvedId}/edit?source=approved`));
    await expect(page.locator('#ttOk')).toHaveValue('35');
    await page.reload();
    await expect(page.locator('#ttOk')).toHaveValue('35');
    } finally { await request.dispose(); await managerRequest.dispose(); }
  });
});
