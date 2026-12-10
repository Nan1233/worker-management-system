'use strict';

// Real HTTP + disposable MySQL coverage for the manual XLBV/SX3 worker path.
// The test uses repository master data but synthetic worker/account/report data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const h = require('./harness');
const {ensureNotificationFixtureSchema}=require('./notificationFixtureSchema');


const opts = { skip: h.skipReason };
const state = {};

async function initializeManualProcessDatabase() {
  const env = process.env;
  const connection = await mysql.createConnection({
    host: env.KTC_IT_DB_HOST, port: Number(env.KTC_IT_DB_PORT || 3306),
    user: env.KTC_IT_DB_USER, password: env.KTC_IT_DB_PASSWORD || '', multipleStatements: true
  });
  try {
    const dbName = String(env.KTC_IT_DB_NAME);
    await connection.query('CREATE DATABASE IF NOT EXISTS ?? CHARACTER SET utf8mb4', [dbName]);
    await connection.query('USE ??', [dbName]);
    const [existing] = await connection.query('SELECT table_name AS name FROM information_schema.tables WHERE table_schema=?', [dbName]);
    if (existing.length) {
      await connection.query('SET FOREIGN_KEY_CHECKS=0');
      for (const row of existing) await connection.query(`DROP TABLE IF EXISTS \`${row.name}\``);
      await connection.query('SET FOREIGN_KEY_CHECKS=1');
    }
    const backend = path.resolve(__dirname, '../..');
    const canonical = fs.readFileSync(path.join(backend, 'database', 'KTC_FULL_DATABASE_CANONICAL_20260817.sql'), 'utf8')
      .replace(/^DROP DATABASE IF EXISTS worker_management;\s*$/m, '')
      .replace(/^CREATE DATABASE worker_management CHARACTER SET utf8mb4;\s*$/m, '')
      .replace(/^USE worker_management;\s*$/m, '');
    await connection.query(canonical);
    const migrations = fs.readdirSync(path.join(backend, 'migrations'))
      .filter((file) => /^\d{3}_.*\.sql$/.test(file) && Number(file.slice(0, 3)) >= 26 && !file.startsWith('062_'))
      .sort();
    for (const file of migrations) await connection.query(fs.readFileSync(path.join(backend, 'migrations', file), 'utf8'));
    // The canonical schema already contains the approved nullable interval
    // columns; omit migration 062 here to avoid applying it twice.
    await ensureNotificationFixtureSchema(connection,env.KTC_IT_DB_NAME);
    const resetTables = new Set([
      'users', 'workers', 'worker_processes', 'manager_processes', 'user_sessions',
      'user_permission_overrides', 'role_permission_overrides', 'activity_logs', 'notifications',
      'production_reports_temp', 'production_temp_deductions', 'production_temp_defects',
      'production_temp_machine_lines', 'production_temp_machine_defects', 'production_reports',
      'production_report_deductions', 'production_report_defects', 'production_report_machine_lines',
      'production_report_machine_defects', 'production_report_snapshots', 'production_report_duplicate_locks',
      'report_action_logs', 'report_edit_logs', 'report_versions', 'report_edit_proposals',
      'machine_production_events', 'machine_production_event_defects'
    ]);
    const [presentRows] = await connection.query(
      'SELECT table_name AS name FROM information_schema.tables WHERE table_schema=?', [dbName]
    );
    for (const { name } of presentRows) if (resetTables.has(name)) {
      await connection.query(`TRUNCATE TABLE \`${name}\``);
    }
  } finally {
    await connection.end();
  }
}

test.before(async () => {
  if (!h.enabled) return;
  const { db } = await h.start({ initializeDatabase: initializeManualProcessDatabase });
  state.db = db;
  for (const processCode of ['XLBV', 'SX3', 'CAN', 'EP']) {
    const [[processRow]] = await db.query('SELECT id FROM processes WHERE process_code=?', [processCode]);
    assert.ok(processRow, `${processCode} canonical process exists`);
    await db.query(
      `INSERT INTO product_standards (process_id,work_type,product_code,standard_output,exclude_kqd_from_tt,status)
       VALUES (?,?,?,?,0,'active')`,
      [processRow.id, processCode, `SYNTH-${processCode}`, 100]
    );
    // Explicit dated synthetic history, independent of the current product master.
    // The lifecycle date (-7) uses version 1; later entry tests use version 2.
    await db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,effective_to,status) VALUES (?,?,80,0,1,?,?,'active'),(?,?,100,0,2,?,NULL,'active')",
      [processRow.id,`SYNTH-${processCode}`,h.vnDate(-30),h.vnDate(-6),processRow.id,`SYNTH-${processCode}`,h.vnDate(-5)]);
    if (['CAN', 'EP'].includes(processCode)) {
      for (const suffix of ['A', 'B']) await db.query(
        `INSERT INTO machines (process_id,machine_code,machine_name,status) VALUES (?,?,?,'active')`,
        [processRow.id, `SYNTH-${processCode}-M${suffix}`, `Machine ${processCode} ${suffix}`]
      );
    }
  }
  await h.createUser(db, {
    username: 'manual-0910-worker', role: 'worker', workerCode: 'MANUAL0910',
    processCodes: ['XLBV', 'SX3', 'CAN', 'EP']
  });
  await h.createUser(db, {
    username: 'manual-0910-manager', role: 'manager', processCodes: ['XLBV', 'SX3', 'CAN', 'EP']
  });
  state.workerToken = (await h.loginWorker('MANUAL0910')).token;
  state.managerToken = (await h.loginManagement('manual-0910-manager', 'Passw0rd!x')).token;
  assert.ok(state.workerToken && state.managerToken, 'synthetic actors must authenticate');
});

test.after(async () => { if (h.enabled) await h.stop(); });

for (const processCode of ['XLBV', 'SX3']) {
  test(`${processCode} manual entry persists, retries idempotently, and approves unchanged time/output`, opts, async () => {
    const workDate = h.vnDate(processCode === 'XLBV' ? -2 : -3);
    const body = await h.manualReportBody(state.db, {
      processCode,
      workDate,
      shift: 'A',
      actualHours: 4.5,
      deductionHours: 0.5,
      ok: 100,
      ng: 0,
      productCode: `SYNTH-${processCode}`,
      standardOutput: 100
    });
    body.client_request_id = `task-${processCode.toLowerCase()}-${Date.now()}`;

    const created = await h.submitReport(state.workerToken, body);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const retry = await h.submitReport(state.workerToken, body);
    assert.ok([200, 201].includes(retry.status), JSON.stringify(retry.body));
    assert.equal(retry.body.id, created.body.id, 'retry reuses the original temp report');

    const [[temp]] = await state.db.query(
      'SELECT process_id, total_time, actual_time, deduction_time, standard_output, actual_output, tt_ok, tt_ng, status FROM production_reports_temp WHERE id=?',
      [created.body.id]
    );
    const [[process]] = await state.db.query('SELECT process_code FROM processes WHERE id=?', [temp.process_id]);
    assert.equal(process.process_code, processCode);
    assert.deepEqual(
      [Number(temp.total_time), Number(temp.actual_time), Number(temp.deduction_time), Number(temp.actual_output), Number(temp.tt_ok), Number(temp.tt_ng), temp.status],
      [5, 4.5, 0.5, 100, 100, 0, 'pending']
    );
    assert.ok(Number(temp.standard_output) > 0, 'the authoritative process standard is retained');

    const approval = () => h.request('POST', '/api/production-temp/approve-selected', {
      token: state.managerToken,
      body: { ids: [created.body.id] }
    });
    const first = await approval();
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const second = await approval();
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.deepEqual(second.body.data.approved_ids, first.body.data.approved_ids);

    const [[approved]] = await state.db.query(
      'SELECT process_id, total_time, actual_time, deduction_time, standard_output, actual_output, tt_ok, tt_ng, status FROM production_reports WHERE source_temp_id=?',
      [created.body.id]
    );
    const [[approvedProcess]] = await state.db.query('SELECT process_code FROM processes WHERE id=?', [approved.process_id]);
    assert.equal(approvedProcess.process_code, processCode);
    assert.deepEqual(
      [Number(approved.total_time), Number(approved.actual_time), Number(approved.deduction_time), Number(approved.actual_output), Number(approved.tt_ok), Number(approved.tt_ng), approved.status],
      [5, 4.5, 0.5, 100, 100, 0, 'approved']
    );
    const [approvedRows] = await state.db.query(
      'SELECT id FROM production_reports WHERE source_temp_id=?', [created.body.id]
    );
    assert.equal(approvedRows.length, 1, 'approval retry does not duplicate the approved report');
  });
}

for (const processCode of ['CAN', 'EP']) {
  test(`${processCode} accepts one machine through HTTP, persists fractional time, and rejects a second machine`, opts, async () => {
    const workDate = h.vnDate(processCode === 'CAN' ? -4 : -5);
    const [[processRow]] = await state.db.query('SELECT id FROM processes WHERE process_code=?', [processCode]);
    const [[deduction]] = await state.db.query(
      "SELECT id FROM deduction_types WHERE process_id=? AND status='active' ORDER BY id LIMIT 1",
      [processRow.id]
    );
    const [machines] = await state.db.query(
      'SELECT id,machine_code FROM machines WHERE process_id=? AND machine_code LIKE ? ORDER BY machine_code',
      [processRow.id, `SYNTH-${processCode}-M%`]
    );
    assert.equal(machines.length, 2);
    const makeLine = (machine) => ({
      machine_id: machine.id, machine_code: machine.machine_code,
      product_code: `SYNTH-${processCode}`, machine_time_hours: 2.5,
      standard_output: 100, ok_quantity: 100, ng_quantity: 0,
      actual_quantity: 100, defects: [], deductions: []
    });
    const validBody = {
      process_id: processRow.id, work_date: workDate, shift: 'A', operation_mode: 'MACHINE',
      machine_no: machines[0].machine_code, product_name: `SYNTH-${processCode}`,
      total_time: 3, actual_time: 2.5, deduction_time: 0.5, standard_output: 100,
      tt_ok: 100, tt_ng: 0, actual_output: 100, defects: [],
      deductions: deduction ? [{ deduction_type_id: deduction.id, hours: 0.5 }] : [],
      machine_lines: [makeLine(machines[0])], client_request_id: `task-${processCode.toLowerCase()}-${Date.now()}`
    };
    const created = await h.submitReport(state.workerToken, validBody);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const [[line]] = await state.db.query(
      'SELECT machine_time_hours,ok_quantity,ng_quantity,counted_output FROM production_temp_machine_lines WHERE temp_report_id=?',
      [created.body.id]
    );
    assert.deepEqual([Number(line.machine_time_hours), Number(line.ok_quantity), Number(line.ng_quantity), Number(line.counted_output)], [2.5, 100, 0, 100]);

    const twoMachineBody = { ...validBody, client_request_id: `task-${processCode.toLowerCase()}-two-${Date.now()}`, machine_lines: machines.map(makeLine) };
    const rejected = await h.submitReport(state.workerToken, twoMachineBody);
    assert.equal(rejected.status, 422, JSON.stringify(rejected.body));
    assert.match(JSON.stringify(rejected.body), /machine|máy/i);

    const approved = await h.request('POST', '/api/production-temp/approve-selected', {
      token: state.managerToken, body: { ids: [created.body.id] }
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    const [[stored]] = await state.db.query(
      'SELECT total_time,actual_time,deduction_time,actual_output,status FROM production_reports WHERE source_temp_id=?',
      [created.body.id]
    );
    assert.deepEqual([Number(stored.total_time), Number(stored.actual_time), Number(stored.deduction_time), Number(stored.actual_output), stored.status], [3, 2.5, 0.5, 100, 'approved']);
  });
}

const {verifyReviewLifecycle}=require('./reviewLifecycleAssertions');
for(const code of ['XLBV','SX3','CAN','EP']){
 test(code+': review transitions, stale edits and approved snapshot integrity',opts,async()=>{
  const body=await h.manualReportBody(state.db,{processCode:code,workDate:h.vnDate(-7),shift:'B',ok:90,actualHours:2,deductionHours:0.5,productCode:'SYNTH-'+code,standardOutput:80});
  const machine=['CAN','EP'].includes(code);
  if(machine){
   const [[row]]=await state.db.query('SELECT id,machine_code FROM machines WHERE process_id=? AND machine_code=?',[body.process_id,'SYNTH-'+code+'-MA']);
   Object.assign(body,{operation_mode:'MACHINE',machine_no:row.machine_code,machine_lines:[{machine_id:row.id,machine_code:row.machine_code,product_code:body.product_name,machine_time_hours:2,standard_output:80,ok_quantity:90,ng_quantity:0,actual_quantity:90,defects:[],deductions:[]}]});
  }
  const [versions]=await state.db.query("SELECT id,standard_output FROM product_standard_versions WHERE process_id=? AND product_code=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)",[body.process_id,body.product_name,body.work_date,body.work_date]);
  assert.equal(versions.length,1);
  assert.equal(Number(versions[0].standard_output),80);
  const historicalVersionId=Number(versions[0].id);
  assert.ok(Number.isSafeInteger(historicalVersionId)&&historicalVersionId>0);
  await verifyReviewLifecycle({db:state.db,workerToken:state.workerToken,managerToken:state.managerToken,body,code,machine,historicalVersionId});
 });
}
