'use strict';

// Starts the REAL backend on a fixed port against a freshly built throw-away
// database and seeds the accounts used by frontend/tests/e2e. Used by
// frontend/playwright.config.ts (webServer). Same safety rules as harness.js
// (KTC_IT_DB_NAME must be ktc_it_*).

const h = require('./harness');

if (!h.enabled) {
  console.error(`E2E server refused: ${h.skipReason}`);
  process.exit(2);
}

const port = Number(process.env.KTC_E2E_API_PORT || 19080);

// server.js installs its own SIGTERM/SIGINT handlers that do not exit the process.
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));

(async () => {
  const { db } = await h.start({ port });
  // Separate full-scope synthetic worker: preserve restricted-worker authorization fixtures.
  await h.createUser(db, { username: 'E2E-ALL', role: 'worker', workerCode: 'E2E-ALL', processCodes: ['GC','MAI','DO','K1','K2','CAN','EP','XLBV','SX3'], fullName: 'Công nhân E2E toàn công đoạn' });
  // Isolated actors for lifecycle tests: do not widen the restricted role fixtures.
  for (const code of ['K1','K2','SX3','CAN','EP','DO']) {
    await h.createUser(db, { username: 'E2E-LIFE-'+code, role:'worker', workerCode:'E2E-LIFE-'+code, processCodes:[code] });
    const [[proc]] = await db.query('SELECT id FROM processes WHERE process_code=?',[code]);
    const product='E2ELIFE'+code;
    if (['CAN','EP','DO'].includes(code)) await db.query("INSERT INTO machines (process_id,machine_code,machine_name,status) VALUES (?,?,?,'active')",[proc.id,'E2ELIFEM'+code,'Synthetic lifecycle '+code]);
    await db.query("INSERT INTO product_standards (process_id,work_type,product_code,standard_output,exclude_kqd_from_tt,status) VALUES (?,?,?,?,0,'active')",[proc.id,code,product,100]);
    await db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,effective_to,status) VALUES (?,?,100,0,1,?,NULL,'active')",[proc.id,product,h.vnDate(-30)]);
  }
  // MAI has one child report per entered run, including repeated machine/product.
  await h.createUser(db, { username: 'E2E-LIFE-MAI', role: 'worker', workerCode: 'E2E-LIFE-MAI', processCodes: ['MAI'], trainingPercent: 50 });
  await h.createUser(db, { username: 'e2e-mai-manager', role: 'manager', processCodes: ['MAI'] });
  const [[mai]] = await db.query("SELECT id FROM processes WHERE process_code='MAI'");
  for (const machine of ['E2EMA', 'E2EMB']) {
    await db.query("INSERT INTO machines (process_id,machine_code,machine_name,status) VALUES (?,?,?,'active')", [mai.id,machine,machine]);
  }
  for (const [product, rate] of [['E2EMX',100],['E2EMY',120]]) {
    await db.query("INSERT INTO product_standards (process_id,work_type,product_code,standard_output,exclude_kqd_from_tt,status) VALUES (?,'MAI',?,?,0,'active')", [mai.id,product,rate+50]);
    await db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,effective_to,status) VALUES (?,?,?,0,1,?,?,'active'),(?,?,?,0,2,?,NULL,'active')", [mai.id,product,rate,h.vnDate(-30),h.vnDate(-1),mai.id,product,rate+50,h.vnDate(0)]);
  }
  await h.createUser(db, {username:'e2e-life-manager',role:'manager',processCodes:['K1','K2','SX3','CAN','EP','DO']});
  await h.createUser(db, { username: 'E2E-W1', role: 'worker', workerCode: 'E2E-W1', processCodes: ['XLBV'], fullName: 'Công nhân E2E' });
  await h.createUser(db, { username: 'e2e-manager', role: 'manager', processCodes: ['XLBV', 'GC'], fullName: 'Quản lý E2E' });
  await h.createUser(db, { username: 'e2e-lead', role: 'lead', processCodes: ['XLBV'], fullName: 'Tổ trưởng E2E' });
  await h.createUser(db, { username: 'e2e-admin', role: 'admin', fullName: 'Admin E2E' });
  await h.createUser(db, { username: 'e2e-pw', role: 'manager', processCodes: ['XLBV'], fullName: 'Quản lý đổi mật khẩu E2E' });
  console.log(`KTC_E2E_API_READY http://127.0.0.1:${port}`);
})().catch((error) => { console.error('E2E server failed', error); process.exit(1); });
