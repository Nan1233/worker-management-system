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
    await h.createUser(db, { username: 'E2E-LIFE-'+code, role:'worker', workerCode:'E2E-LIFE-'+code, processCodes:[code], trainingPercent: process.env.KTC_TASK17_E2E02_INSPECTION==='1' && code==='K2' ? 50 : 100 });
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
  // Separate dashboard-only actors and approved historical fixtures; no lifecycle account mutations.
  const dashboardActor=await h.createUser(db,{username:'E2E-DASH',role:'worker',workerCode:'E2E-DASH',processCodes:['XLBV','CAN','EP','SX3']});
  await h.createUser(db,{username:'e2e-dash-manager',role:'manager',processCodes:['XLBV','CAN','EP','SX3']});
  for(const [code,product,ok,ng,output] of [['XLBV','UI-ZERO',0,0,0],['XLBV','UI-VALID',90,3,93],['XLBV','UI-INVALID',1.5,0,1.5],['CAN','UI-CAN',0,0,0],['EP','UI-EP',80,0,80],['SX3','UI-SX3',20,0,20]]){
    const [[p]]=await db.query('SELECT id FROM processes WHERE process_code=?',[code]);
    await db.query("INSERT INTO production_reports (worker_id,process_id,work_date,shift,product_name,operation_mode,tt_ok,tt_ng,actual_output,actual_time,total_time,deduction_time,standard_output,status) VALUES (?,?,?,?,?,'MANUAL',?,?,?,2,2,0,80,'approved')",[dashboardActor.workerId,p.id,h.vnDate(0),'A',product,ok,ng,output]);
  }
  // Dedicated GC browser fixture is opt-in; all existing 38 tests retain their original seed.
  if (process.env.KTC_TASK17_E2E01 === '1') {
    const [[gc]] = await db.query("SELECT id FROM processes WHERE process_code='GC'");
    if (Number(gc.id) !== 1) throw Error('Unexpected synthetic GC process ID');
    // Reuse a canonical shared-number machine only in this fresh disposable schema.
    const [existing] = await db.query("SELECT id FROM machines WHERE process_id=? AND machine_code='5'",[gc.id]);
    if(existing.length>1)throw Error('Ambiguous GC fixture machine');
    if(existing.length) await db.query("UPDATE machines SET gc_work_type='LONG',is_automatic=1,max_workers_per_machine=2,output_basis='MACHINE',status='active' WHERE id=?",[existing[0].id]);
    else await db.query("INSERT INTO machines (process_id,machine_code,machine_name,gc_work_type,is_automatic,max_workers_per_machine,output_basis,status) VALUES (?,'5','Synthetic shared GC 5','LONG',1,2,'MACHINE','active')",[gc.id]);
    await db.query("INSERT INTO product_standards (process_id,work_type,product_code,standard_output,exclude_kqd_from_tt,status) VALUES (?,'Lồng','E2EGC17',100,0,'active')",[gc.id]);
    await db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,effective_to,status) VALUES (?,'E2EGC17',100,0,1,?,NULL,'active')",[gc.id,h.vnDate(-30)]);
    for (const [code,training] of [['E2E-GC-A',100],['E2E-GC-B',50]]) {
      await h.createUser(db,{username:code,role:'worker',workerCode:code,processCodes:['GC'],trainingPercent:training});
    }
    await h.createUser(db,{username:'e2e-gc-manager',role:'manager',processCodes:['GC']});
    if(process.env.KTC_TASK17_E2E02_GC==='1'){
      for(const [machine,automatic,basis] of [['E2EGC-N',0,'PRODUCT'],['6',1,'MACHINE']]){
        const [rows]=await db.query('SELECT id FROM machines WHERE process_id=? AND machine_code=?',[gc.id,machine]);
        if(rows.length>1)throw Error('Ambiguous GC fixture machine');
        if(rows.length)await db.query("UPDATE machines SET gc_work_type='LONG',is_automatic=?,max_workers_per_machine=1,output_basis=?,status='active' WHERE id=?",[automatic,basis,rows[0].id]);
        else await db.query("INSERT INTO machines (process_id,machine_code,machine_name,gc_work_type,is_automatic,max_workers_per_machine,output_basis,status) VALUES (?,?,?,'LONG',?,1,?,'active')",[gc.id,machine,machine,automatic,basis]);
      }
    }
    console.log('TASK17_E2E01_DISPOSABLE_FIXTURE_READY');
  }
  console.log(`KTC_E2E_API_READY http://127.0.0.1:${port}`);
})().catch((error) => { console.error('E2E server failed', error); process.exit(1); });
