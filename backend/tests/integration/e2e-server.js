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
  // GC manual lifecycle has its own restricted actor and CUT master standard.
  await h.createUser(db,{username:'E2E-LIFE-GC',role:'worker',workerCode:'E2E-LIFE-GC',processCodes:['GC'],trainingPercent:50});
  await h.createUser(db,{username:'e2e-gc-life-manager',role:'manager',processCodes:['GC']});
  const [[gcLife]]=await db.query("SELECT id FROM processes WHERE process_code='GC'");
  await db.query("INSERT INTO product_standards (process_id,work_type,product_code,standard_output,exclude_kqd_from_tt,status) VALUES (?,'LONG','E2ELIFEGC',150,0,'active')",[gcLife.id]);
  await db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,effective_to,status) VALUES (?,'E2ELIFEGC',100,0,1,?,?,'active'),(?,'E2ELIFEGC',150,0,2,?,NULL,'active')",[gcLife.id,h.vnDate(-30),h.vnDate(-1),gcLife.id,h.vnDate(0)]);
  for(const [code,trainingPercent] of [['E2E-SHARED-A',100],['E2E-SHARED-B',50]]) {
    await h.createUser(db,{username:code,role:'worker',workerCode:code,processCodes:['GC'],trainingPercent});
  }
  await db.query("INSERT INTO machines (process_id,machine_code,machine_name,gc_work_type,max_workers_per_machine,is_automatic,status) VALUES (?,'C5','Synthetic shared 5','CUT',2,1,'active') ON DUPLICATE KEY UPDATE gc_work_type='CUT',max_workers_per_machine=2,is_automatic=1,status='active'",[gcLife.id]);
  await db.query("INSERT INTO product_standards (process_id,work_type,product_code,standard_output,exclude_kqd_from_tt,status) VALUES (?,'CUT','C987654-AUTO',100,0,'active')",[gcLife.id]);
  await db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,status) VALUES (?,'C987654-AUTO',100,0,1,?,'active')",[gcLife.id,h.vnDate(-30)]);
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
  // Separate dashboard-only actors and approved historical fixtures; no lifecycle account mutations.
  const dashboardActor=await h.createUser(db,{username:'E2E-DASH',role:'worker',workerCode:'E2E-DASH',processCodes:['XLBV','CAN','EP','SX3']});
  await h.createUser(db,{username:'e2e-dash-manager',role:'manager',processCodes:['XLBV','CAN','EP','SX3']});
  for(const [code,product,ok,ng,output] of [['XLBV','UI-ZERO',0,0,0],['XLBV','UI-VALID',90,3,93],['XLBV','UI-INVALID',1.5,0,1.5],['CAN','UI-CAN',0,0,0],['EP','UI-EP',80,0,80],['SX3','UI-SX3',20,0,20]]){
    const [[p]]=await db.query('SELECT id FROM processes WHERE process_code=?',[code]);
    await db.query("INSERT INTO production_reports (worker_id,process_id,work_date,shift,product_name,operation_mode,tt_ok,tt_ng,actual_output,actual_time,total_time,deduction_time,standard_output,status) VALUES (?,?,?,?,?,'MANUAL',?,?,?,2,2,0,80,'approved')",[dashboardActor.workerId,p.id,h.vnDate(0),'A',product,ok,ng,output]);
  }
  console.log(`KTC_E2E_API_READY http://127.0.0.1:${port}`);
})().catch((error) => { console.error('E2E server failed', error); process.exit(1); });
