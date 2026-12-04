'use strict';
// Explicit manual benchmark; starts its own disposable backend and local Vite.
// Never point this runner at an existing application or remote database.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { randomBytes } = require('node:crypto');
const net = require('node:net');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const { chromium, _electron } = require('../frontend/node_modules/playwright');
const mode = process.argv[2];
assert.ok(['web', 'desktop'].includes(mode), 'Usage: node scripts/personnel-benchmark.cjs web|desktop');
assert.equal(process.env.KTC_49_ALLOW_DISPOSABLE_DB, '1', 'Explicit disposable DB consent required');
assert.equal(process.env.KTC_IT_DB_HOST, '127.0.0.1', 'Local disposable database only');
assert.ok(/^ktc_it_issue49_[a-zA-Z0-9_]+$/.test(process.env.KTC_IT_DB_NAME || ''), 'Dedicated ktc_it_issue49_* database required; tables will be rebuilt');
assert.ok(process.env.KTC_IT_DB_USER, 'Dedicated database user required');
const count = Number(process.env.KTC_49_SAMPLES || 20);
assert.ok(Number.isInteger(count) && count >= 2 && count <= 50);
const children = [];
const token = randomBytes(4).toString('hex');
function port() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const n = server.address().port; server.close(e => e ? reject(e) : resolve(n)); });
  });
}
function start(file, args, cwd, env, ready) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, ...args], { cwd, env, stdio: ['ignore','pipe','pipe'] });
    children.push(child);
    let output = '';
    const timer = setTimeout(() => reject(new Error('Local server startup timeout')), 120000);
    child.once('error', e => { clearTimeout(timer); reject(e); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error('Local server exited: ' + code)); });
    child.stdout.on('data', chunk => {
      output = (output + chunk.toString()).slice(-16000);
      if (ready(output)) { clearTimeout(timer); resolve(child); }
    });
    // Do not print environment, credentials, or backend logs.
    child.stderr.resume();
  });
}
async function main() {
  let browser, electron, context;
  try {
    const ap = await port(); const wp = await port();
    assert.notEqual(ap, wp);
    const api = 'http://127.0.0.1:' + ap, web = 'http://127.0.0.1:' + wp;
    const env = { ...process.env, KTC_E2E_API_PORT: String(ap), CORS_ORIGINS: web, KTC_PERSONNEL_TIMING: 'true', KTC_CLOUDFLARE_WORKER: 'false' };
    await start(path.join(root,'backend/tests/integration/e2e-server.js'), [], path.join(root,'backend'), env, s => s.includes('KTC_E2E_API_READY ' + api));
    await start(path.join(root,'frontend/node_modules/vite/bin/vite.js'), ['--host','127.0.0.1','--port',String(wp),'--strictPort','--mode','development'], path.join(root,'frontend'), { ...env, VITE_API_URL: api + '/api' }, s => s.includes(web));
    let page;
    if (mode === 'desktop') {
      electron = await _electron.launch({ executablePath: require('../desktop/node_modules/electron'), args: [path.join(root,'desktop/scripts/personnel-benchmark-renderer.cjs')], env: { ...process.env, KTC_49_WEB: web, KTC_49_API: api } });
      page = await electron.firstWindow();
      context = page.context();
    } else {
      browser = await chromium.launch();
      context = await browser.newContext({ viewport: { width:1440, height:900 }, serviceWorkers:'block' });
      page = await context.newPage();
    }
    await context.route('**/*', route => {
      const u = new URL(route.request().url());
      return [web,api].includes(u.origin) || ['data:','blob:','about:'].includes(u.protocol) ? route.continue() : route.abort();
    });
    await page.goto(web + '/#/login');
    await page.getByPlaceholder('Nhập mã nhân viên').fill('e2e-manager');
    await page.getByRole('button',{name:/Tiếp tục/}).click();
    await page.getByTestId('login-role-management').click();
    await page.locator('input[type=password]').fill('Passw0rd!x');
    await page.getByRole('button',{name:/Đăng nhập|Tiếp tục|Vào/}).first().click();
    await page.waitForURL(/#\/manager(?:\/|$)/);
    await page.goto(web + '/#/manager/workers');
    await page.getByRole('table').waitFor();
    const rows = [];
    for (let i=0;i<count;i++) {
      const code = 'B49-' + token + '-' + i;
      const open = performance.now();
      await page.getByRole('button',{name:'Công nhân',exact:true}).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      const form_ms = performance.now() - open;
      await dialog.getByLabel('Họ và tên',{exact:true}).fill(code);
      await dialog.getByLabel('Tên đăng nhập',{exact:true}).fill(code);
      await dialog.getByLabel('Mã công nhân',{exact:true}).fill(code);
      await dialog.getByRole('checkbox').first().check();
      const start = performance.now();
      const post = page.waitForResponse(r => r.url() === api+'/api/users' && r.request().method() === 'POST');
      await dialog.getByRole('button',{name:'Lưu thay đổi'}).click();
      const response = await post;
      const result = await response.json();
      const api_ms = performance.now() - start;
      assert.equal(response.status(),201); assert.equal(result.success,true);
      assert.ok(Number(result.data?.id)>0 && Number(result.data?.worker_id)>0);
      await dialog.waitFor({state:'hidden'});
      const form_closed_ms = performance.now() - start;
      await page.getByRole('row').filter({has:page.getByText(code,{exact:true})}).first().waitFor();
      const list_visible_ms = performance.now() - start;
      rows.push({sample:i+1,form_ms,api_ms,form_closed_ms,list_visible_ms});
    }
    const metrics = {};
    for (const key of ['form_ms','api_ms','form_closed_ms','list_visible_ms']) {
      const v = rows.slice(1).map(r=>r[key]).sort((a,b)=>a-b);
      metrics[key]={first:rows[0][key],subsequent_p50:v[Math.ceil(v.length*.5)-1],subsequent_p95:v[Math.ceil(v.length*.95)-1],max:Math.max(...rows.map(r=>r[key]))};
    }
    console.log(JSON.stringify({mode,environment:'local-disposable-real-api',desktop_scope:mode==='desktop'?'isolated Electron renderer, not installed Setup':undefined,samples:rows,metrics},null,2));
  } finally {
    try { if(electron) await electron.close(); } finally {
      try { if(browser) await browser.close(); } finally { for(const child of children.reverse()) child.kill('SIGTERM'); }
    }
  }
}
main().catch(e=>{console.error('Issue 49 benchmark failed:',e.message);process.exitCode=1;});
