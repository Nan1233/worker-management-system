'use strict';

// Focused HTTP → disposable MySQL → approval checks for Kiểm 1 and Kiểm 2.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./harness');
const {ensureNotificationFixtureSchema}=require('./notificationFixtureSchema');


const options = { skip: h.skipReason };
const state = {};

// The canonical schema already contains migration 062's interval columns.
// Build this disposable DB directly from that canonical snapshot so the HTTP
// tests exercise its current schema without applying the non-idempotent DDL a
// second time. The regular harness continues to cover its migration sequence.
async function initializeDisposableCanonicalDatabase() {
  const mysql = require('mysql2/promise');
  const connection = await mysql.createConnection({
    host: process.env.KTC_IT_DB_HOST,
    port: Number(process.env.KTC_IT_DB_PORT || 3306),
    user: process.env.KTC_IT_DB_USER,
    password: process.env.KTC_IT_DB_PASSWORD || '',
    database: process.env.KTC_IT_DB_NAME,
    multipleStatements: true,
  });
  try {
    const [tables] = await connection.query(
      'SELECT table_name AS name FROM information_schema.tables WHERE table_schema=?',
      [process.env.KTC_IT_DB_NAME]
    );
    if (tables.length) {
      await connection.query('SET FOREIGN_KEY_CHECKS=0');
      for (const table of tables) await connection.query(`DROP TABLE IF EXISTS \`${table.name}\``);
      await connection.query('SET FOREIGN_KEY_CHECKS=1');
    }
    const canonical = fs.readFileSync(path.join(__dirname, '../../database/KTC_FULL_DATABASE_CANONICAL_20260817.sql'), 'utf8')
      .replace(/^DROP DATABASE IF EXISTS worker_management;\s*$/m, '')
      .replace(/^CREATE DATABASE worker_management CHARACTER SET utf8mb4;\s*$/m, '')
      .replace(/^USE worker_management;\s*$/m, '');
    await connection.query(canonical);
    const migrationDir = path.join(__dirname, '../../migrations');
    const migrationFiles = fs.readdirSync(migrationDir)
      .filter((file) => /^\d{3}_.*\.sql$/.test(file) && Number(file.slice(0, 3)) >= 26 && !file.startsWith('062_'))
      .sort();
    for (const file of migrationFiles) {
      await connection.query(fs.readFileSync(path.join(migrationDir, file), 'utf8'));
    }
    await ensureNotificationFixtureSchema(connection,process.env.KTC_IT_DB_NAME);
    for (const table of [
      'users', 'workers', 'worker_processes', 'manager_processes', 'user_sessions',
      'user_permission_overrides', 'role_permission_overrides', 'activity_logs', 'notifications',
      'production_reports_temp', 'production_temp_deductions', 'production_temp_defects',
      'production_temp_machine_lines', 'production_temp_machine_defects', 'production_reports',
      'production_report_deductions', 'production_report_defects', 'production_report_machine_lines',
      'production_report_machine_defects', 'production_report_snapshots', 'production_report_duplicate_locks',
      'report_action_logs', 'report_edit_logs', 'report_versions', 'report_edit_proposals',
      'machine_production_events', 'machine_production_event_defects'
    ]) {
      const [[exists]] = await connection.query(
        'SELECT 1 AS present FROM information_schema.tables WHERE table_schema=? AND table_name=? LIMIT 1',
        [process.env.KTC_IT_DB_NAME, table]
      );
      if (exists) await connection.query(`TRUNCATE TABLE \`${table}\``);
    }
  } finally {
    await connection.end();
  }
}

test.before(async () => {
  if (!h.enabled) return;
  const { db } = await h.start({ initializeDatabase: initializeDisposableCanonicalDatabase });
  state.db = db;
  state.workers = {};
  state.managers = {};
  for (const code of ['K1', 'K2']) {
    const suffix = code.toLowerCase();
    state.workers[code] = await h.createUser(db, {
      username: `IT-${code}-WORKER`, role: 'worker', workerCode: `IT-${code}-WORKER`, processCodes: [code]
    });
    state.managers[code] = await h.createUser(db, {
      username: `it-${suffix}-manager`, role: 'manager', processCodes: [code]
    });
    state[`workerToken${code}`] = (await h.loginWorker(`IT-${code}-WORKER`)).token;
    state[`managerToken${code}`] = (await h.loginManagement(`it-${suffix}-manager`, 'Passw0rd!x')).token;
  }
});

test.after(async () => { if (h.enabled) await h.stop(); });

for (const code of ['K1', 'K2']) {
  test(`${code}: manual report persists distinct gross/net/deduction and approves in process scope`, options, async () => {
    const token = state[`workerToken${code}`];
    const managerToken = state[`managerToken${code}`];
    const body = await h.manualReportBody(state.db, {
      processCode: code, workDate: h.vnDate(-1), shift: 'A', ok: 120, ng: 0,
      actualHours: 2, deductionHours: 1
    });

    const submitted = await h.submitReport(token, body);
    assert.equal(submitted.status, 201, JSON.stringify(submitted.body));
    const tempId = submitted.body.id;
    const [tempRows] = await state.db.query(
      'SELECT status, total_time, actual_time, deduction_time, standard_output, tt_ok, tt_ng, actual_output FROM production_reports_temp WHERE id=?',
      [tempId]
    );
    assert.equal(tempRows.length, 1);
    assert.equal(String(tempRows[0].status), 'pending');
    assert.equal(Number(tempRows[0].total_time), 3);
    assert.equal(Number(tempRows[0].actual_time), 2);
    assert.equal(Number(tempRows[0].deduction_time), 1);
    assert.ok(Number(tempRows[0].standard_output) > 0);
    assert.equal(Number(tempRows[0].tt_ok), 120);
    assert.equal(Number(tempRows[0].tt_ng), 0);
    assert.equal(Number(tempRows[0].actual_output), 120);

    const approved = await h.request('POST', '/api/production-temp/approve-selected', {
      token: managerToken, body: { ids: [tempId] }
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    const [rows] = await state.db.query(
      `SELECT pr.status, pr.process_id, pr.total_time, pr.actual_time, pr.deduction_time,
              pr.standard_output, pr.tt_ok, pr.tt_ng, pr.actual_output, p.process_code
         FROM production_reports pr JOIN processes p ON p.id=pr.process_id
        WHERE pr.source_temp_id=?`, [tempId]
    );
    assert.equal(rows.length, 1);
    assert.equal(String(rows[0].status), 'approved');
    assert.equal(String(rows[0].process_code), code);
    assert.equal(Number(rows[0].total_time), 3);
    assert.equal(Number(rows[0].actual_time), 2);
    assert.equal(Number(rows[0].deduction_time), 1);
    assert.equal(Number(rows[0].tt_ok), 120);
    assert.equal(Number(rows[0].tt_ng), 0);
    assert.equal(Number(rows[0].actual_output), 120);
  });
}

const {verifyReviewLifecycle}=require('./reviewLifecycleAssertions');
for(const code of ['K1','K2']){
 test(code+': review transitions, stale edits and approved snapshot integrity',options,async()=>{
  // Seed a dedicated synthetic product with an independently defined historical
  // rate. Do not derive history from the current master rate or send a version
  // ID in the HTTP payload: submission must resolve it by report date.
  const db=state.db;
  const [[proc]]=await db.query('SELECT id FROM processes WHERE process_code=?',[code]);
  const product='IT-RESTORE-'+code;
  const workDate=h.vnDate(-6);
  const historicalRate=100;
  await db.query("INSERT INTO product_standards (process_id,work_type,product_code,standard_output,status) VALUES (?,?,?,?, 'active')",[proc.id,code,product,150]);
  await db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,effective_to,status) VALUES (?,?,?,0,1,?,?,'active')",[proc.id,product,historicalRate,h.vnDate(-30),h.vnDate(-3)]);
  await db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,status) VALUES (?,?,150,0,2,?,'active')",[proc.id,product,h.vnDate(-2)]);
  const [versions]=await db.query("SELECT id,standard_output FROM product_standard_versions WHERE process_id=? AND product_code=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)",[proc.id,product,workDate,workDate]);
  assert.equal(versions.length,1);
  const historicalVersionId=Number(versions[0].id);
  assert.ok(Number.isSafeInteger(historicalVersionId)&&historicalVersionId>0);
  assert.equal(Number(versions[0].standard_output),historicalRate);
  const body=await h.manualReportBody(db,{processCode:code,workDate,shift:'B',ok:90,actualHours:2,deductionHours:0.5,productCode:product,standardOutput:historicalRate});
  await verifyReviewLifecycle({db,workerToken:state['workerToken'+code],managerToken:state['managerToken'+code],body,code,historicalVersionId});
 });
}


// Verify existing form contract (entered net + detailed deduction) through
// real HTTP. This does not claim independent Owner F mapping.
for(const code of ['K1','K2']){
 test(code+': approved historical training aggregate and Worker/Manager API parity',options,async()=>{
  const db=state.db,date=h.vnDate(-9),worker=state.workers[code];
  const [[proc]]=await db.query('SELECT id FROM processes WHERE process_code=?',[code]);
  const product='SYNTH-OWNER-'+code;
  await db.query("INSERT INTO product_standards (process_id,work_type,product_code,standard_output,status) VALUES (?,?,?,?, 'active')",[proc.id,code,product,100]);
  await db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,status) VALUES (?,?,100,0,1,?,'active')",[proc.id,product,h.vnDate(-30)]);
  // A dedicated synthetic employee prevents altering the existing lifecycle fixture.
  const person=await h.createUser(db,{username:'owner-oracle-'+code,role:'worker',workerCode:'OWNER-'+code,processCodes:[code],trainingPercent:50});
  const token=(await h.loginWorker(person.workerCode)).token, manager=state['managerToken'+code];
  const body=await h.manualReportBody(db,{processCode:code,workDate:date,shift:'A',ok:200,actualHours:4,deductionHours:1,productCode:product,standardOutput:100});
  const created=await h.submitReport(token,body);assert.equal(created.status,201,JSON.stringify(created.body));
  const approval=await h.request('POST','/api/production-temp/approve-selected',{token:manager,body:{ids:[created.body.id]}});
  assert.equal(approval.status,200,JSON.stringify(approval.body));
  const id=approval.body.data.approved_ids[0];
  const detail=await h.request('GET','/api/production/'+id,{token});
  assert.equal(detail.status,200,JSON.stringify(detail.body));
  const keys=['total_time','actual_time','deduction_time','standard_output','training_percent_snapshot','actual_output','tt_ok','tt_ng'];
  assert.deepEqual(keys.map(k=>Number(detail.body.data[k])),[5,4,1,100,50,200,200,0]);
  const list=await h.request('GET','/api/production?date_from='+date+'&date_to='+date+'&process_id='+proc.id,{token:manager});
  assert.equal(list.status,200,JSON.stringify(list.body));
  const row=list.body.data.find(r=>Number(r.id)===Number(id));assert.ok(row);
  assert.deepEqual(keys.map(k=>Number(row[k])),[5,4,1,100,50,200,200,0]);
  const monthly=await h.request('GET','/api/production?date_from='+date+'&date_to='+date+'&process_id='+proc.id+'&monthly_worker_summary=1',{token:manager});
  assert.equal(monthly.status,200,JSON.stringify(monthly.body));
  const m=monthly.body.inspection_monthly_summary.find(r=>Number(r.worker_id)===Number(person.workerId)&&r.process_code===code);
  assert.ok(m);assert.deepEqual([m.planned_output,m.actual_output,m.percent,m.score],[200,200,100,25]);
  const dashboard=await h.request('GET','/api/dashboard/summary?from='+date+'&to='+date+'&process_id='+proc.id,{token:manager});
  assert.equal(dashboard.status,200,JSON.stringify(dashboard.body));
  const w=dashboard.body.data.worker_summary.find(r=>Number(r.worker_id)===Number(person.workerId));assert.ok(w);
  assert.deepEqual([w.planned_output,w.actual_output,w.worker_hours,w.completion_percent],[200,200,4,100]);
 });
}
