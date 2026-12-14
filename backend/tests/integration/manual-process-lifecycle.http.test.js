'use strict';

// Real HTTP + disposable MySQL coverage for the manual XLBV/SX3 worker path.
// The test uses repository master data but synthetic worker/account/report data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const h = require('./harness');
const {validateTarget,assertRuntime,verifyIdentity}=require('./disposableGuard.cjs');
const {ensureNotificationFixtureSchema}=require('./notificationFixtureSchema');


const opts = { skip: h.skipReason };
const state = {};


const canQuantityColumns = {
  production_reports_temp: ['tt_ok','tt_ng'],
  production_reports: ['tt_ok','tt_ng'],
  production_temp_defects: ['quantity'],
  production_report_defects: ['quantity'],
  production_temp_machine_lines: ['ok_quantity','ng_quantity'],
  production_report_machine_lines: ['ok_quantity','ng_quantity'],
  production_temp_machine_defects: ['quantity'],
  production_report_machine_defects: ['quantity']
};

async function verifyCanMigration(connection, dbName, sql) {
  assert.match(dbName, /^ktc_it_[A-Za-z0-9_]+$/);
  // Canonical snapshot already contains 063. Reconstruct the exact signed
  // BIGINT columns from the pre-063 canonical schema, then run actual SQL.
  const fixtures = [];
  const columns = async (table, names) => (await connection.query(
    'SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS default_value FROM information_schema.columns WHERE table_schema=? AND table_name=? AND COLUMN_NAME IN (?) ORDER BY COLUMN_NAME',
    [dbName, table, names]
  ))[0];
  const [[proc]] = await connection.query("SELECT id FROM processes WHERE process_code='CAN'");
  const [defects] = await connection.query("SELECT id,defect_code FROM defect_types WHERE process_id=? ORDER BY id LIMIT 1",[proc.id]);
  assert.ok(defects.length, 'CAN master defect for migration fixture');
  const defect = defects[0];
  const actor = await h.createUser(connection,{username:'migration-063-worker',role:'worker',workerCode:'MIG063',processCodes:['CAN']});
  for (const [table,names] of Object.entries(canQuantityColumns)) {
    await connection.query('ALTER TABLE ?? '+names.map(()=> 'MODIFY COLUMN ?? BIGINT NOT NULL DEFAULT 0').join(', '),[table,...names]);
    assert.deepEqual((await columns(table,names)).map(row=>row.type),names.map(()=> 'bigint'));
  }
  for (const pending of [true,false]) {
    const parent = pending ? 'production_reports_temp' : 'production_reports';
    const prefix = pending ? 'production_temp' : 'production_report';
    const fk = pending ? 'temp_report_id' : 'report_id';
    const [report] = await connection.query('INSERT INTO ?? (worker_id,process_id,work_date,shift,tt_ok,tt_ng,actual_output) VALUES (?,?,?,?,?,?,?)',[parent,actor.workerId,proc.id,h.vnDate(-10),'D',123,7,130]);
    fixtures.push([parent,report.insertId,['tt_ok','tt_ng'],['123','7']]);
    const [child] = await connection.query('INSERT INTO ?? (??,defect_type_id,quantity) VALUES (?,?,?)',[prefix+'_defects',fk,report.insertId,defect.id,7]);
    fixtures.push([prefix+'_defects',child.insertId,['quantity'],['7']]);
    const [line] = await connection.query('INSERT INTO ?? (??,machine_code,product_code,ok_quantity,ng_quantity,counted_output) VALUES (?,?,?,?,?,?)',[prefix+'_machine_lines',fk,report.insertId,'MIG063','MIG063',123,7,130]);
    fixtures.push([prefix+'_machine_lines',line.insertId,['ok_quantity','ng_quantity'],['123','7']]);
    const [detail] = await connection.query('INSERT INTO ?? (machine_line_id,defect_type_id,defect_code,quantity) VALUES (?,?,?,?)',[prefix+'_machine_defects',line.insertId,defect.id,defect.defect_code,7]);
    fixtures.push([prefix+'_machine_defects',detail.insertId,['quantity'],['7']]);
  }
  await connection.query(sql);
  for (const [table,names] of Object.entries(canQuantityColumns)) {
    const rows = await columns(table,names);
    assert.equal(rows.length,names.length,table);
    for (const row of rows) {
      assert.equal(row.type,'decimal(21,2)',table+'.'+row.name);
      assert.equal(row.nullable,'NO');
      assert.equal(Number(row.default_value),0);
    }
  }
  for (const [table,id,names,values] of fixtures) {
    const [[row]] = await connection.query('SELECT ?? FROM ?? WHERE id=?',[names,table,id]);
    assert.deepEqual(names.map(name=>String(row[name])),values.map(value=>value+'.00'),table+' historical integers preserved');
  }
  state.canMigrationVerified = true;
}

async function initializeManualProcessDatabase(connection) {
  const env = process.env;
  const target=validateTarget(env);
  assertRuntime(env,target,globalThis);
  const dbName=target.database;
  {
    const existing=await verifyIdentity(connection,dbName);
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
    for (const file of migrations) {
      const sql = fs.readFileSync(path.join(backend, 'migrations', file), 'utf8');
      if (file === '063_can_kg_quantity_precision.sql') await verifyCanMigration(connection,dbName,sql);
      else await h.applyMigration(connection, file, sql);
    }
    assert.equal(state.canMigrationVerified,true,'migration 063 actually exercised');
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
    await verifyIdentity(connection,dbName);
    assertRuntime(env,target,globalThis);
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
    if(processCode==='XLBV')body.extra_data={...body.extra_data,xlbv_mapping_v1:{version:'xlbv-v1',classification:'DIRECT',eligibleHours:4,maxReportHours:999,trainingFactor:0}};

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
      product_code: `SYNTH-${processCode}`, machine_time_hours: 2.5, actual_time_hours: 2.5, deduction_time_hours: 0,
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
    let epDefect=null;
    if(processCode==='EP'){
      const [[defect]]=await state.db.query("SELECT id,defect_code FROM defect_types WHERE process_id=? AND status='active' ORDER BY id LIMIT 1",[processRow.id]);
      assert.ok(defect&&deduction);epDefect={defect_type_id:defect.id,defect_code:defect.defect_code,quantity:3};
      Object.assign(validBody,{tt_ok:97,tt_ng:3,defects:[epDefect]});
      Object.assign(validBody.machine_lines[0],{ok_quantity:97,ng_quantity:3,defects:[epDefect],machine_time_hours:3,deduction_time_hours:.5,deductions:validBody.deductions});
    }
    const created = await h.submitReport(state.workerToken, validBody);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const [[line]] = await state.db.query(
      'SELECT machine_time_hours,ok_quantity,ng_quantity,counted_output FROM production_temp_machine_lines WHERE temp_report_id=?',
      [created.body.id]
    );
    assert.deepEqual([Number(line.machine_time_hours), Number(line.ok_quantity), Number(line.ng_quantity), Number(line.counted_output)], processCode==='EP'?[3,97,3,100]:[2.5,100,0,100]);

    const twoMachineBody = { ...validBody, client_request_id: `task-${processCode.toLowerCase()}-two-${Date.now()}`, machine_lines: machines.map(machine=>({...validBody.machine_lines[0],machine_id:machine.id,machine_code:machine.machine_code})) };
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
    if(processCode==='EP'){
      await h.createUser(state.db,{username:'ep-accounting-admin',role:'admin',processCodes:['EP']});
      const token=(await h.loginManagement('ep-accounting-admin','Passw0rd!x')).token;
      const dashboard=await h.request('GET','/api/dashboard/summary?from='+workDate+'&to='+workDate+'&process_id='+processRow.id,{token});
      assert.equal(dashboard.status,200,JSON.stringify(dashboard.body));
      const data=dashboard.body.data;
      assert.deepEqual([data.approved_count,data.total_ok,data.total_ng],[1,97,3]);
      assert.deepEqual([data.machine_performance.machine_count,data.machine_performance.machine_line_count,data.machine_performance.total_machine_hours,data.machine_performance.counted_output,data.machine_performance.total_ok,data.machine_performance.total_ng],[1,1,3,100,97,3]);
      assert.deepEqual([data.worker_summary[0].worker_hours,data.worker_summary[0].actual_output,data.worker_summary[0].planned_output],[2.5,100,250]);
      assert.equal(data.worker_summary[0].completion_percent,40);
      const [[parent]]=await state.db.query('SELECT * FROM production_reports WHERE source_temp_id=?',[created.body.id]);
      const [[child]]=await state.db.query('SELECT * FROM production_report_machine_lines WHERE report_id=?',[parent.id]);
      assert.deepEqual([Number(parent.tt_ok),Number(parent.tt_ng),Number(child.ok_quantity),Number(child.ng_quantity),Number(child.counted_output),Number(child.machine_time_hours),Number(child.deduction_time_hours)],[97,3,97,3,100,3,.5]);
      const [ng]=await state.db.query('SELECT defect_type_id,quantity FROM production_report_defects WHERE report_id=?',[parent.id]);
      assert.deepEqual(ng.map(x=>[Number(x.defect_type_id),Number(x.quantity)]),[[Number(epDefect.defect_type_id),3]]);
      const [ded]=await state.db.query('SELECT deduction_type_id,hours FROM production_report_deductions WHERE report_id=?',[parent.id]);
      assert.deepEqual(ded.map(x=>[Number(x.deduction_type_id),Number(x.hours)]),[[Number(deduction.id),.5]]);
      const {buildCommonProcessMonthlySummaries}=require('../../services/maiDoMonthlySummary');
      const [monthly]=buildCommonProcessMonthlySummaries([parent,parent]);
      assert.deepEqual([monthly.report_count,monthly.actual_output,monthly.tt_ok,monthly.tt_ng,monthly.actual_time,monthly.total_time,monthly.deduction_time,monthly.planned_output,monthly.percent,monthly.score],[1,100,97,3,2.5,3,.5,250,40,0]);
      const exp=await h.request('GET','/api/reports/export-excel/company-data?date='+workDate+'&process_codes=EP&fresh=1',{token});
      assert.equal(exp.status,200,JSON.stringify(exp.body));
      const payload=exp.body.data, reports=payload.processes.EP.reports.filter(x=>Number(x.id)===Number(parent.id));
      assert.equal(reports.length,1);
      assert.deepEqual([Number(reports[0].actual_output),Number(reports[0].tt_ok),Number(reports[0].tt_ng),Number(reports[0].actual_time),Number(reports[0].total_time),Number(reports[0].deduction_time)],[100,97,3,2.5,3,.5]);
      if(process.env.KTC_EP_WORKBOOK_FIXTURE){
        assert.equal(process.env.NODE_ENV,'test');assert.match(process.env.KTC_IT_DB_NAME,/^ktc_it_/);
        fs.writeFileSync(process.env.KTC_EP_WORKBOOK_FIXTURE,JSON.stringify({payload:{...payload,processes:{EP:{...payload.processes.EP,reports}}},reportIds:[Number(parent.id)],date:workDate}));
        const desktop=path.resolve(__dirname,'../../../desktop');
        const ExcelJS=require(path.join(desktop,'node_modules/exceljs'));
        const {buildProcessWorkbookLocal}=require(path.join(desktop,'electron/monthlyWorkbookLocal.cjs'));
        const {readExcelChanges}=require(path.join(desktop,'electron/excelDbSync.cjs'));
        const {WORKBOOK1_FORMS}=require(path.join(desktop,'electron/originalProcessExcelTemplate.cjs'));
        const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ktc-ep-sync-'));
        const db=state.db;
        const snapshot=async()=>Promise.all([
          db.query('SELECT id,worker_id,process_id,source_temp_id,work_date,shift,machine_no,product_name,standard_output,standard_version_id,total_time,actual_time,deduction_time,actual_output,tt_ok,tt_ng FROM production_reports WHERE id=?',[parent.id]),
          db.query('SELECT * FROM production_report_machine_lines WHERE report_id=? ORDER BY id',[parent.id]),
          db.query('SELECT * FROM production_report_defects WHERE report_id=? ORDER BY id',[parent.id]),
          db.query('SELECT * FROM production_report_deductions WHERE report_id=? ORDER BY id',[parent.id]),
          db.query('SELECT * FROM production_report_machine_defects WHERE machine_line_id=? ORDER BY id',[child.id])
        ]).then(x=>x.map(r=>r[0]));
        const auditCounts=async()=>Promise.all([
          db.query("SELECT COUNT(*) n FROM report_versions WHERE report_type='approved' AND report_id=?",[parent.id]),
          db.query("SELECT COUNT(*) n FROM activity_logs WHERE entity_type='approved_report' AND entity_id=?",[String(parent.id)])
        ]).then(x=>x.map(r=>Number(r[0][0].n)));
        const before=await snapshot(),counts=await auditCounts();
        try{
          const file=path.join(dir,'EP.xlsx');
          const built=await buildProcessWorkbookLocal({date:workDate,processCode:'EP',payload:{...payload,processes:{EP:{...payload.processes.EP,reports}}}});
          fs.writeFileSync(file,built.buffer);
          const baseline=await readExcelChanges(file,{readOnly:true});
          assert.equal(baseline.managed,true);
          assert.deepEqual(baseline.changes,[]);
          assert.deepEqual(await snapshot(),before);
          assert.deepEqual(await auditCounts(),counts);
          const wb=new ExcelJS.Workbook();await wb.xlsx.readFile(file);
          const sheet=wb.getWorksheet(WORKBOOK1_FORMS.EP.sheet);
          const meta=JSON.parse(String(wb.getWorksheet('_KTC_SYNC').getCell('A1').value));
          const idCol=meta.columns.find(c=>c.key==='id').index,noteCol=meta.columns.find(c=>c.key==='note').index;
          let row;sheet.eachRow(r=>{if(Number(r.getCell(idCol).value)===Number(parent.id))row=r;});
          assert.ok(row);
          const note='EP synthetic workbook note';
          row.getCell(noteCol).value=note;await wb.xlsx.writeFile(file);
          const parsed=await readExcelChanges(file,{readOnly:true});
          assert.equal(parsed.changes.length,1);
          assert.equal(parsed.changes[0].id,Number(parent.id));
          assert.deepEqual(parsed.changes[0].patch,{note});
          const imported=await h.request('POST','/api/production/excel-sync',{token,body:{changes:parsed.changes}});
          assert.equal(imported.status,200,JSON.stringify(imported.body));
          assert.equal(imported.body.succeeded,1);
          assert.deepEqual(await snapshot(),before);
          const [[updated]]=await db.query('SELECT note FROM production_reports WHERE id=?',[parent.id]);
          assert.equal(updated.note,note);
          const after=await auditCounts();assert.ok(after[0]>counts[0]&&after[1]>counts[1]);
          const replay=await h.request('POST','/api/production/excel-sync',{token,body:{changes:parsed.changes}});
          assert.equal(replay.status,207,JSON.stringify(replay.body));
          assert.equal(replay.body.results[0].status,409);
          assert.deepEqual(await snapshot(),before);assert.deepEqual(await auditCounts(),after);
          const detail=await h.request('GET','/api/production/'+parent.id,{token});
          assert.equal(detail.status,200);
          const edit=await h.request('PUT','/api/production/'+parent.id,{token:state.managerToken,body:{note:'EP web note',reason:'EP identity regression',expected_updated_at:detail.body.data.updated_at}});
          assert.equal(edit.status,200,JSON.stringify(edit.body));
          assert.deepEqual(await snapshot(),before);
          const [reasonRows]=await db.query("SELECT change_reason FROM report_versions WHERE report_type='approved' AND report_id=? AND version_no=?",[parent.id,Number(edit.body.version)]);
          assert.equal(reasonRows[0].change_reason,'EP identity regression');
          console.log('EP workbook unchanged, note-only import/web edit, immutable child IDs, audit and stale 409 verified');
        }finally{fs.rmSync(dir,{recursive:true,force:true});}

      }
    }
  });
}

const {verifyReviewLifecycle}=require('./reviewLifecycleAssertions');
for(const code of ['XLBV','SX3','CAN','EP']){
 test(code+': review transitions, stale edits and approved snapshot integrity',opts,async()=>{
  const body=await h.manualReportBody(state.db,{processCode:code,workDate:h.vnDate(-7),shift:'B',ok:90,actualHours:2,deductionHours:0.5,productCode:'SYNTH-'+code,standardOutput:80});
  if(code==='XLBV'){
   body.extra_data={...body.extra_data,xlbv_mapping_v1:{version:'xlbv-v1',classification:'DIRECT',eligibleHours:2}};
   const [[defect]]=await state.db.query("SELECT id,defect_code FROM defect_types WHERE process_id=? AND status='active' ORDER BY id LIMIT 1",[body.process_id]);
   assert.ok(defect);assert.equal(body.deductions.length,1);
   Object.assign(body,{tt_ng:3,actual_output:93,defects:[{defect_type_id:defect.id,defect_code:defect.defect_code,quantity:3}]});
   await h.createUser(state.db,{username:'xlbv-peer',role:'worker',workerCode:'XLBVPEER',processCodes:['XLBV']});
   await h.createUser(state.db,{username:'xlbv-outsider',role:'manager',processCodes:['EP']});
  }
  const machine=['CAN','EP'].includes(code);
  if(machine){
   const [[row]]=await state.db.query('SELECT id,machine_code FROM machines WHERE process_id=? AND machine_code=?',[body.process_id,'SYNTH-'+code+'-MA']);
   Object.assign(body,{operation_mode:'MACHINE',machine_no:row.machine_code,machine_lines:[{machine_id:row.id,machine_code:row.machine_code,product_code:body.product_name,machine_time_hours:2,actual_time_hours:2,deduction_time_hours:0,standard_output:80,ok_quantity:90,ng_quantity:0,actual_quantity:90,defects:[],deductions:[]}]});
  }
  const [versions]=await state.db.query("SELECT id,standard_output FROM product_standard_versions WHERE process_id=? AND product_code=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)",[body.process_id,body.product_name,body.work_date,body.work_date]);
  assert.equal(versions.length,1);
  assert.equal(Number(versions[0].standard_output),80);
  const historicalVersionId=Number(versions[0].id);
  assert.ok(Number.isSafeInteger(historicalVersionId)&&historicalVersionId>0);
  await verifyReviewLifecycle({db:state.db,workerToken:state.workerToken,managerToken:state.managerToken,body,code,machine,historicalVersionId,...(code==='XLBV'?{peerToken:(await h.loginWorker('XLBVPEER')).token,outsiderToken:(await h.loginManagement('xlbv-outsider','Passw0rd!x')).token}:{})});
 });
}

test('CAN migration 063 preserves pre-migration integer rows and widens all twelve quantity columns',opts,()=>{
  assert.equal(state.canMigrationVerified,true);
});

test('CAN decimal quantities survive submit, pending edit, approval, approved edit and restore',opts,async()=>{
  const db=state.db;
  const body=await h.manualReportBody(db,{processCode:'CAN',workDate:h.vnDate(-1),shift:'C',ok:12.35,ng:0.15,actualHours:2,deductionHours:0,productCode:'SYNTH-CAN',standardOutput:100});
  const [[machine]]=await db.query('SELECT id,machine_code FROM machines WHERE process_id=? AND machine_code=?',[body.process_id,'SYNTH-CAN-MA']);
  assert.ok(machine);
  // Explicit synthetic defect identities avoid assuming the production catalogue has two active rows.
  for(const suffix of ['A','B']) await db.query("INSERT INTO defect_types(process_id,defect_code,defect_name,sort_order,status) VALUES (?,?,?,999,'active')",[body.process_id,'SYNTH-CAN-NG-'+suffix,'Synthetic CAN NG '+suffix]);
  const [types]=await db.query("SELECT id,defect_code FROM defect_types WHERE process_id=? AND defect_code IN ('SYNTH-CAN-NG-A','SYNTH-CAN-NG-B') ORDER BY defect_code",[body.process_id]);
  assert.equal(types.length,2);
  const quantities=(ok,details)=> {
    const defects=details.map((quantity,index)=>({defect_type_id:types[index].id,defect_code:types[index].defect_code,quantity}));
    const ng=details.reduce((sum,value)=>sum+Math.round(value*100),0)/100;
    const actual=(Math.round(ok*100)+Math.round(ng*100))/100;
    return {tt_ok:ok,tt_ng:ng,actual_output:actual,defects,machine_lines:[{machine_id:machine.id,machine_code:machine.machine_code,product_code:body.product_name,machine_time_hours:2,actual_time_hours:2,deduction_time_hours:0,standard_output:100,ok_quantity:ok,ng_quantity:ng,actual_quantity:actual,defects,deductions:[]}]};
  };
  Object.assign(body,{operation_mode:'MACHINE',machine_no:machine.machine_code},quantities(12.35,[0.15]));
  const assertTotals=(row,expected,line=false)=>{
    assert.ok(row);
    const keys=line?['ok_quantity','ng_quantity','counted_output']:['tt_ok','tt_ng','actual_output'];
    assert.deepEqual(keys.map(key=>Number(row[key])),[expected.tt_ok,expected.tt_ng,expected.actual_output]);
  };
  const assertDetails=(rows,expected)=>{
    assert.ok(Array.isArray(rows));
    const sorted=items=>items.map(d=>[Number(d.defect_type_id),Number(d.quantity)]).sort((a,b)=>a[0]-b[0]);
    assert.deepEqual(sorted(rows),sorted(expected.defects));
  };
  const verify=async(pending,id,expected)=>{
    const parent=pending?'production_reports_temp':'production_reports';
    const prefix=pending?'production_temp':'production_report';
    const fk=pending?'temp_report_id':'report_id';
    const [[row]]=await db.query('SELECT * FROM ?? WHERE id=?',[parent,id]);
    assertTotals(row,expected);
    assert.equal(row.status,pending?'pending':'approved');
    const [lines]=await db.query('SELECT * FROM ?? WHERE ??=?',[prefix+'_machine_lines',fk,id]);
    assert.equal(lines.length,1);
    assertTotals(lines[0],expected,true);
    assert.ok(Number(lines[0].standard_version_id)>0);
    const [details]=await db.query('SELECT defect_type_id,quantity FROM ?? WHERE ??=?',[prefix+'_defects',fk,id]);
    assertDetails(details,expected);
    const [machineDetails]=await db.query('SELECT defect_type_id,quantity FROM ?? WHERE machine_line_id=?',[prefix+'_machine_defects',lines[0].id]);
    assertDetails(machineDetails,expected);
    const json=typeof lines[0].defects_json==='string'?JSON.parse(lines[0].defects_json):lines[0].defects_json;
    assertDetails(json,expected);
    const api=await h.request('GET',(pending?'/api/production-temp/':'/api/production/')+id,{token:pending?state.workerToken:state.managerToken});
    assert.equal(api.status,200,JSON.stringify(api.body));
    assertTotals(api.body.data,expected);
    assertDetails(api.body.data.defects,expected);
    assertDetails(api.body.data.worker_defects,expected);
    if (pending) {
      assert.equal(Number(api.body.data.ng_detail_total),expected.tt_ng);
      assert.equal(Number(api.body.data.ng_unclassified),0);
      assert.equal(api.body.data.ng_detail_complete,true);
    }
    assert.equal(api.body.data.machine_lines.length,1);
    assertTotals(api.body.data.machine_lines[0],expected,true);
    assertDetails(api.body.data.machine_lines[0].defects,expected);
    assert.ok(api.body.data.updated_at);
    return {row,line:lines[0],version:api.body.data.updated_at};
  };
  const invalid=structuredClone(body);
  invalid.tt_ok=12.351;invalid.actual_output=12.501;
  invalid.machine_lines[0].ok_quantity=12.351;invalid.machine_lines[0].actual_quantity=12.501;
  invalid.client_request_id+='-invalid';
  const rejected=await h.submitReport(state.workerToken,invalid);
  assert.equal(rejected.status,422,JSON.stringify(rejected.body));
  const created=await h.submitReport(state.workerToken,body);
  assert.equal(created.status,201,JSON.stringify(created.body));
  const id=created.body.id;
  const submitted=await verify(true,id,body);
  const edited=quantities(12.35,[0.10,0.20]);
  assert.equal(edited.tt_ng,0.30);
  assert.equal(edited.actual_output,12.65);
  const pending=await h.request('PUT','/api/production-temp/'+id,{token:state.workerToken,body:{...body,...edited,note:'CAN pending decimal edit',expected_updated_at:submitted.version}});
  assert.equal(pending.status,200,JSON.stringify(pending.body));
  await verify(true,id,edited);
  const approval=await h.request('POST','/api/production-temp/approve-selected',{token:state.managerToken,body:{ids:[id]}});
  assert.equal(approval.status,200,JSON.stringify(approval.body));
  const approvedId=approval.body.data.approved_ids[0];
  const approved=await verify(false,approvedId,edited);
  const change=async(expected,version,lineId,note)=>h.request('PUT','/api/production/'+approvedId,{token:state.managerToken,body:{note,reason:'CAN decimal regression',expected_updated_at:version,machine_lines:[{id:Number(lineId),ok_quantity:expected.tt_ok,ng_quantity:expected.tt_ng,actual_quantity:expected.actual_output,defects:expected.defects.map(({defect_type_id,quantity})=>({defect_type_id,quantity}))}]}});
  const target=quantities(13.25,[0.10,0.20]);
  const changed=await change(target,approved.version,approved.line.id,'CAN approved decimal edit');
  assert.equal(changed.status,200,JSON.stringify(changed.body));
  const targetState=await verify(false,approvedId,target);
  const [[snapshot]]=await db.query("SELECT version_no,snapshot_json FROM report_versions WHERE report_type='approved' AND report_id=? AND version_no=?",[approvedId,Number(changed.body.version)]);
  assert.ok(snapshot,'persisted version_no from approved edit');
  const snap=typeof snapshot.snapshot_json==='string'?JSON.parse(snapshot.snapshot_json):snapshot.snapshot_json;
  assertTotals(snap.report,target);
  assertTotals(snap.machineLines[0].line,target,true);
  const later=quantities(14.10,[0.15]);
  const second=await change(later,targetState.version,targetState.line.id,'CAN later decimal edit');
  assert.equal(second.status,200,JSON.stringify(second.body));
  const laterState=await verify(false,approvedId,later);
  const restored=await h.request('POST','/api/production/'+approvedId+'/versions/'+snapshot.version_no+'/restore',{token:state.managerToken,body:{expected_updated_at:laterState.version,reason:'Restore CAN decimal snapshot'}});
  assert.equal(restored.status,200,JSON.stringify(restored.body));
  await verify(false,approvedId,target);
});

test('quantity precision boundary rejects fractions outside CAN, including real EP HTTP',opts,async()=>{
  const {validProcessQuantity}=require('../../../shared/productionMetricPrimitives.cjs');
  const {validateProductionReport}=require('../../utils/reportValidation');
  const {PROCESS_IDS}=require('../../domain/processMachinePolicy');
  for(const code of ['GC','MAI','DO','K1','K2','EP','XLBV','SX3']){
    assert.equal(validProcessQuantity(12.35,code),false,code);
    assert.equal(validProcessQuantity(0.15,code),false,code);
    assert.equal(validProcessQuantity(12,code),true,code);
    const result=validateProductionReport({process_id:PROCESS_IDS[code],work_date:h.vnDate(-1),shift:'C',operation_mode:'MANUAL',product_name:'SYNTH-'+code,total_time:2,actual_time:2,deduction_time:0,standard_output:100,tt_ok:12.35,tt_ng:0,actual_output:12.35,defects:[],deductions:[]});
    assert.ok(result.errors.tt_ok,code+' OK precision');
    assert.ok(result.errors.actual_output,code+' KQSX precision');
  }
  const body=await h.manualReportBody(state.db,{processCode:'EP',workDate:h.vnDate(-1),shift:'D',ok:12.35,actualHours:2,deductionHours:0,productCode:'SYNTH-EP',standardOutput:100});
  const [[machine]]=await state.db.query('SELECT id,machine_code FROM machines WHERE process_id=? AND machine_code=?',[body.process_id,'SYNTH-EP-MA']);
  Object.assign(body,{operation_mode:'MACHINE',machine_no:machine.machine_code,machine_lines:[{machine_id:machine.id,machine_code:machine.machine_code,product_code:body.product_name,machine_time_hours:2,actual_time_hours:2,deduction_time_hours:0,standard_output:100,ok_quantity:12.35,ng_quantity:0,actual_quantity:12.35,defects:[],deductions:[]}]});
  const rejected=await h.submitReport(state.workerToken,body);
  assert.equal(rejected.status,422,JSON.stringify(rejected.body));
  // Same fixture with integer quantity must succeed: rules out unrelated validation failures.
  body.tt_ok=12;body.actual_output=12;body.machine_lines[0].ok_quantity=12;body.machine_lines[0].actual_quantity=12;body.client_request_id+='-integer';
  const accepted=await h.submitReport(state.workerToken,body);
  assert.equal(accepted.status,201,JSON.stringify(accepted.body));
});


test('XLBV HTTP rejects fractional production before persistence',opts,async()=>{
 const body=await h.manualReportBody(state.db,{processCode:'XLBV',workDate:h.vnDate(-1),shift:'C',actualHours:2,deductionHours:0,ok:12,ng:0,productCode:'SYNTH-XLBV',standardOutput:100});
 body.tt_ok=12.5;body.actual_output=12.5;
 if(Number(body.process_id)===6||Number(body.process_id)===60004)body.extra_data={...body.extra_data,xlbv_mapping_v1:{version:'xlbv-v1',classification:'DIRECT',eligibleHours:2}};
 const rejected=await h.submitReport(state.workerToken,body);assert.equal(rejected.status,422,JSON.stringify(rejected.body));
 body.tt_ok=12;body.actual_output=12;body.client_request_id+='-integer';
 const accepted=await h.submitReport(state.workerToken,body);assert.equal(accepted.status,201,JSON.stringify(accepted.body));
});


test('SX3 HTTP rejects fractional production before persistence',opts,async()=>{
 const body=await h.manualReportBody(state.db,{processCode:'SX3',workDate:h.vnDate(-1),shift:'C',actualHours:2,deductionHours:0,ok:12,ng:0,productCode:'SYNTH-SX3',standardOutput:100});
 body.tt_ok=12.5;body.actual_output=12.5;
 const rejected=await h.submitReport(state.workerToken,body);assert.equal(rejected.status,422,JSON.stringify(rejected.body));
 body.tt_ok=12;body.actual_output=12;body.client_request_id+='-integer';
 const accepted=await h.submitReport(state.workerToken,body);assert.equal(accepted.status,201,JSON.stringify(accepted.body));
});


// Dedicated CI shard enables the shared policy before harness/server load.
test('Active CAN: transfer, return, retry, contention, review and persistence',{skip:h.skipReason || (process.env.KTC_TEST_CAN_PARTICIPATION!=='1' ? 'Dedicated CAN-policy CI shard only' : false)},async()=>{
  assert.equal(process.env.NODE_ENV,'test');
  assert.equal(process.env.KTC_TEST_CAN_PARTICIPATION,'1');
  assert.equal(require('../../domain/canParticipationActivation').CAN_PARTICIPATION_WRITERS_READY,true);
  const db=state.db, date=h.vnDate(-2);
  const [[proc]]=await db.query("SELECT id FROM processes WHERE process_code='CAN'");
  const [machines]=await db.query("SELECT id,machine_code FROM machines WHERE process_id=? AND machine_code LIKE 'SYNTH-CAN-M%' ORDER BY machine_code",[proc.id]);
  assert.equal(machines.length,2);
  await h.createUser(db,{username:'can-capacity-peer',role:'worker',workerCode:'CANPEER',processCodes:['CAN']});
  const peer=(await h.loginWorker('CANPEER')).token;
  const make=(index,start,end,key,day=date,shift='A')=>{
    const machine=machines[index];
    const line={machine_id:machine.id,machine_code:machine.machine_code,product_code:'SYNTH-CAN',
      participation_start_at:start,participation_end_at:end,machine_time_hours:1,actual_time_hours:1,deduction_time_hours:0,
      ok_quantity:12.35,ng_quantity:0,actual_quantity:12.35,defects:[],deductions:[],standard_output:100};
    return {process_id:proc.id,work_date:day,shift,operation_mode:'MACHINE',machine_no:machine.machine_code,product_name:'SYNTH-CAN',
      total_time:1,actual_time:1,deduction_time:0,standard_output:100,tt_ok:12.35,tt_ng:0,actual_output:12.35,
      defects:[],deductions:[],machine_lines:[line],client_request_id:'can-active-'+key};
  };
  const at=t=>date+' '+t+':00';
  const submit=(body,token=state.workerToken)=>h.submitReport(token,body);
  const success=async(body,token)=>{const r=await submit(body,token);assert.equal(r.status,201,JSON.stringify(r.body));return Number(r.body.id);};
  const detail=async(id,approved=false)=>{
    const r=await h.request('GET',(approved?'/api/production/':'/api/production-temp/')+id,{token:approved?state.managerToken:state.workerToken});
    assert.equal(r.status,200,JSON.stringify(r.body));return r.body.data;
  };
  const verify=async(id,body,approved=false)=>{
    const table=approved?'production_reports':'production_reports_temp',child=approved?'production_report_machine_lines':'production_temp_machine_lines',fk=approved?'report_id':'temp_report_id';
    const [[parent]]=await db.query('SELECT * FROM ?? WHERE id=?',[table,id]);
    const [lines]=await db.query('SELECT *,CAST(participation_start_at AS CHAR) AS start_at,CAST(participation_end_at AS CHAR) AS end_at FROM ?? WHERE ??=?',[child,fk,id]);
    assert.equal(lines.length,1);const line=lines[0],expected=body.machine_lines[0];
    assert.equal(String(line.start_at).slice(0,19),expected.participation_start_at);assert.equal(String(line.end_at).slice(0,19),expected.participation_end_at);
    assert.deepEqual([Number(parent.total_time),Number(parent.actual_time),Number(parent.deduction_time),Number(parent.actual_output),Number(line.machine_time_hours),Number(line.deduction_time_hours),Number(line.ok_quantity)],[1,1,0,12.35,1,0,12.35]);
    const api=await detail(id,approved);assert.equal(api.machine_lines.length,1);assert.ok(api.machine_lines[0].participation_start_at);assert.ok(api.machine_lines[0].participation_end_at);
    return {parent,line,api};
  };
  // A new active CAN report must have a genuine bounded interval. Check
  // the HTTP boundary and absence of writes, not only the pure interval helper.
  const invalidIntervals=[
    make(0,at('08:00'),at('08:00'),'invalid-empty'),
    make(0,at('11:00'),at('08:00'),'invalid-reversed'),
    make(0,at('01:00'),at('14:00'),'invalid-too-long'),
    make(0,'not-a-date',at('10:00'),'invalid-malformed'),
    make(0,null,at('10:00'),'invalid-missing'),
    make(0,at('08:00'),at('10:00'),'invalid-selected-day',h.vnDate(-3))
  ];
  for(const invalid of invalidIntervals){
    const response=await submit(invalid);
    assert.equal(response.status,422,JSON.stringify(response.body));
    const [[count]]=await db.query('SELECT COUNT(*) n FROM production_reports_temp WHERE client_request_id=?',[invalid.client_request_id]);
    assert.equal(Number(count.n),0,'invalid CAN interval must not persist a parent');
  }
  const a=make(0,at('08:00'),at('11:00'),'a'),b=make(1,at('11:00'),at('14:00'),'b'),c=make(0,at('14:00'),at('16:00'),'c');
  const id=await success(a);const bId=await success(b);const cId=await success(c);
  assert.equal(new Set([id,bId,cId]).size,3);
  const retry=await submit(a);assert.ok([200,201].includes(retry.status),JSON.stringify(retry.body));assert.equal(Number(retry.body.id),id);
  const changedRetry=await submit({...a,note:'different payload'});assert.equal(changedRetry.status,409,JSON.stringify(changedRetry.body));
  await verify(id,a);await verify(bId,b);await verify(cId,c);
  const denied=async(body,token)=>{const r=await submit(body,token);assert.equal(r.status,422,JSON.stringify(r.body));};
  await denied(make(1,at('09:00'),at('10:00'),'worker-overlap'));
  await denied(make(0,at('09:00'),at('10:00'),'machine-overlap'),peer);
  const race=await Promise.all([submit(make(0,at('16:00'),at('18:00'),'race-a')),submit(make(0,at('16:00'),at('18:00'),'race-b'),peer)]);
  assert.deepEqual(race.map(r=>r.status).sort((a,b)=>a-b),[201,422],JSON.stringify(race));
  const [raceRows]=await db.query("SELECT id FROM production_reports_temp WHERE client_request_id IN ('can-active-race-a','can-active-race-b')");
  assert.equal(raceRows.length,1,'losing admission leaves no parent');
  const edit=async(body)=>h.request('PUT','/api/production-temp/'+id,{token:state.workerToken,body:{...body,expected_updated_at:(await detail(id)).updated_at}});
  const conflicting=await edit({...a,machine_no:machines[1].machine_code,machine_lines:[{...b.machine_lines[0]}]});
  assert.equal(conflicting.status,422,JSON.stringify(conflicting.body));await verify(id,a);
  const edited=await edit({...a,note:'active CAN edit'});assert.equal(edited.status,200,JSON.stringify(edited.body));await verify(id,a);
  const reject=await h.request('POST','/api/production-temp/reject-selected',{token:state.managerToken,body:{ids:[id],reason:'CAN runtime reject'}});
  assert.equal(reject.status,200,JSON.stringify(reject.body));assert.equal((await detail(id)).status,'rejected');
  const blocker=await success(make(0,at('08:00'),at('10:00'),'resubmit-blocker'),peer);
  const blocked=await edit({...a,note:'must remain rejected'});
  assert.equal(blocked.status,422,JSON.stringify(blocked.body));assert.equal((await detail(id)).status,'rejected');
  const release=await h.request('POST','/api/production-temp/reject-selected',{token:state.managerToken,body:{ids:[blocker],reason:'release test reservation'}});
  assert.equal(release.status,200,JSON.stringify(release.body));
  const resubmit=await edit({...a,note:'active CAN resubmit'});assert.equal(resubmit.status,200,JSON.stringify(resubmit.body));await verify(id,a);
  const approval=await h.request('POST','/api/production-temp/approve-selected',{token:state.managerToken,body:{ids:[id,bId,cId]}});
  assert.equal(approval.status,200,JSON.stringify(approval.body));
  const [[approved]]=await db.query('SELECT id FROM production_reports WHERE source_temp_id=?',[id]);assert.ok(approved);
  const saved=await verify(approved.id,a,true);
  for(const [tempId,expected] of [[bId,b],[cId,c]]){
    const [[row]]=await db.query('SELECT id FROM production_reports WHERE source_temp_id=?',[tempId]);
    assert.ok(row);await verify(row.id,expected,true);
  }
  const [[sum]]=await db.query('SELECT COUNT(*) n,SUM(actual_time) worker_hours,SUM(deduction_time) deductions,SUM(actual_output) output FROM production_reports WHERE source_temp_id IN (?,?,?)',[id,bId,cId]);
  assert.deepEqual([Number(sum.n),Number(sum.worker_hours),Number(sum.deductions),Number(sum.output)],[3,3,0,37.05]);
  const [[machineSum]]=await db.query('SELECT SUM(l.machine_time_hours) hours,SUM(l.counted_output) output FROM production_report_machine_lines l JOIN production_reports r ON r.id=l.report_id WHERE r.source_temp_id IN (?,?,?)',[id,bId,cId]);
  assert.deepEqual([Number(machineSum.hours),Number(machineSum.output)],[3,37.05]);
  await denied(make(0,at('09:00'),at('10:00'),'approved-overlap'),peer);
  const update=await h.request('PUT','/api/production/'+approved.id,{token:state.managerToken,body:{note:'active approved edit',reason:'CAN runtime edit',expected_updated_at:saved.api.updated_at}});
  assert.equal(update.status,200,JSON.stringify(update.body));const after=await verify(approved.id,a,true);
  const restore=await h.request('POST','/api/production/'+approved.id+'/versions/'+update.body.version+'/restore',{token:state.managerToken,body:{reason:'CAN runtime restore',expected_updated_at:after.api.updated_at}});
  assert.equal(restore.status,200,JSON.stringify(restore.body));await verify(approved.id,a,true);
  const current=await verify(approved.id,a,true);
  const qty=await h.request('PUT','/api/production/'+approved.id,{token:state.managerToken,body:{reason:'CAN production quantity edit',expected_updated_at:current.api.updated_at,machine_lines:[{id:Number(current.line.id),ok_quantity:13.25,ng_quantity:0,actual_quantity:13.25,defects:[]}]}});
  assert.equal(qty.status,200,JSON.stringify(qty.body));
  const [[qtyParent]]=await db.query('SELECT actual_output,tt_ok,tt_ng FROM production_reports WHERE id=?',[approved.id]);
  const [[qtyLine]]=await db.query('SELECT ok_quantity,ng_quantity,counted_output,CAST(participation_start_at AS CHAR) start_at,CAST(participation_end_at AS CHAR) end_at FROM production_report_machine_lines WHERE report_id=?',[approved.id]);
  assert.deepEqual([Number(qtyParent.actual_output),Number(qtyParent.tt_ok),Number(qtyParent.tt_ng),Number(qtyLine.ok_quantity),Number(qtyLine.ng_quantity),Number(qtyLine.counted_output)],[13.25,13.25,0,13.25,0,13.25]);
  assert.equal(String(qtyLine.start_at).slice(0,19),a.machine_lines[0].participation_start_at);assert.equal(String(qtyLine.end_at).slice(0,19),a.machine_lines[0].participation_end_at);
  // Restore an older interval against a deliberately occupied synthetic historical
  // snapshot. Approved interval edits are not exposed by the existing CAN editor.
  // Use fixture SQL only to represent an imported historical version, then invoke
  // the real restore API and assert that no version, audit or aggregate changes.
  const [[targetVersion]]=await db.query("SELECT version_no,snapshot_json FROM report_versions WHERE report_type='approved' AND report_id=? AND version_no=?",[approved.id,Number(update.body.version)]);
  assert.ok(targetVersion);
  const target=typeof targetVersion.snapshot_json==='string'?JSON.parse(targetVersion.snapshot_json):structuredClone(targetVersion.snapshot_json);
  target.machineLines[0].line.participation_start_at=b.machine_lines[0].participation_start_at;
  target.machineLines[0].line.participation_end_at=b.machine_lines[0].participation_end_at;
  const [[nextVersion]]=await db.query("SELECT COALESCE(MAX(version_no),0)+1 AS n FROM report_versions WHERE report_type='approved' AND report_id=?",[approved.id]);
  const conflictingVersion=Number(nextVersion.n);
  await db.query("INSERT INTO report_versions (report_type,report_id,version_no,snapshot_json,change_reason) VALUES ('approved',?,?,?,?)",[approved.id,conflictingVersion,JSON.stringify(target),'Synthetic imported historical conflict']);
  const [[original]]=await db.query("SELECT snapshot_json FROM report_versions WHERE report_type='approved' AND report_id=? AND version_no=?",[approved.id,targetVersion.version_no]);
  assert.deepEqual(original.snapshot_json,targetVersion.snapshot_json,'historical version remains immutable');
  const beforeConflict=await detail(approved.id,true);
  const versionAuditCounts=async()=>[
    Number((await db.query("SELECT COUNT(*) n FROM report_versions WHERE report_type='approved' AND report_id=?",[approved.id]))[0][0].n),
    Number((await db.query("SELECT COUNT(*) n FROM activity_logs WHERE entity_type='approved_report' AND entity_id=?",[String(approved.id)]))[0][0].n)
  ];
  const beforeCounts=await versionAuditCounts();
  const refused=await h.request('POST','/api/production/'+approved.id+'/versions/'+conflictingVersion+'/restore',{token:state.managerToken,body:{reason:'CAN overlapping historical restore',expected_updated_at:beforeConflict.updated_at}});
  assert.equal(refused.status,422,JSON.stringify(refused.body));
  assert.match(JSON.stringify(refused.body),/MACHINE_WORKER_LIMIT_EXCEEDED|chồng lấn/i);
  const afterConflict=await detail(approved.id,true);
  assert.equal(afterConflict.updated_at,beforeConflict.updated_at);
  assert.deepEqual(await versionAuditCounts(),beforeCounts);
  assert.equal(Number(afterConflict.actual_output),13.25);
  // Verify monthly Q6 on actual persisted approved rows (no fixture-only totals).
  const [monthlyRows]=await db.query('SELECT * FROM production_reports WHERE source_temp_id IN (?,?,?)',[id,bId,cId]);
  const {buildCommonProcessMonthlySummaries}=require('../../services/maiDoMonthlySummary');
  const [monthly]=buildCommonProcessMonthlySummaries([...monthlyRows,...monthlyRows]);
  assert.deepEqual([monthly.report_count,monthly.actual_output,monthly.tt_ok,monthly.tt_ng,monthly.actual_time,monthly.total_time,monthly.deduction_time,monthly.planned_output,monthly.score],[3,37.95,37.95,0,3,3,0,300,0]);
  assert.ok(Math.abs(monthly.percent-37.95/300*100)<1e-9);
  // Read the actual consumer payload, not only the monthly helper.
  await h.createUser(db,{username:'can-runtime-admin',role:'admin',processCodes:['CAN']});
  const admin=(await h.loginManagement('can-runtime-admin','Passw0rd!x')).token;
  const dashboard=await h.request('GET','/api/dashboard/summary?from='+date+'&to='+date+'&process_id='+proc.id,{token:admin});
  assert.equal(dashboard.status,200,JSON.stringify(dashboard.body));
  const dash=dashboard.body.data;
  const worker=dash.worker_summary.find(row=>Number(row.worker_id)===Number(monthlyRows[0].worker_id));
  assert.ok(worker,JSON.stringify(dash.worker_summary));
  assert.equal(Number(worker.actual_output),37.95);
  assert.equal(Number(worker.worker_hours),3);
  const exportResult=await h.request('GET','/api/reports/export-excel/company-data?date='+date+'&process_codes=CAN&fresh=1',{token:admin});
  assert.equal(exportResult.status,200,JSON.stringify(exportResult.body));
  const exported=exportResult.body.data.processes.CAN.reports.filter(row=>monthlyRows.some(saved=>Number(saved.id)===Number(row.id)));
  assert.equal(exported.length,3);
  assert.equal(Math.round(exported.reduce((sum,row)=>sum+Number(row.actual_output),0)*100),3795);
  assert.equal(exported.reduce((sum,row)=>sum+Number(row.actual_time),0),3);
  // Owner-approved actual intervals: shift labels have no fixed clock window;
  // the selected production date owns the complete overnight report.
  const nightDate=h.vnDate(-5),nextDate=h.vnDate(-4);
  const night=make(1,nightDate+' 23:00:00',nextDate+' 11:00:00','overnight',nightDate,'B');
  const nightId=await success(night);await verify(nightId,night);
  await denied(make(1,nextDate+' 00:00:00',nextDate+' 01:00:00','overnight-overlap',nextDate,'A'),peer);
  // Fail at the audit INSERT, after parent and detail persistence in the same transaction.
  const rollbackDate=h.vnDate(-3);
  const fault=make(0,rollbackDate+' 08:00:00',rollbackDate+' 10:00:00','audit-fault',rollbackDate);
  const [[deduction]]=await db.query("SELECT id FROM deduction_types WHERE process_id=? AND status='active' ORDER BY id LIMIT 1",[proc.id]);
  const [[defect]]=await db.query("SELECT id,defect_code FROM defect_types WHERE process_id=? AND status='active' ORDER BY id LIMIT 1",[proc.id]);
  assert.ok(deduction&&defect);
  const deductions=[{deduction_type_id:deduction.id,hours:.5}],defects=[{defect_type_id:defect.id,defect_code:defect.defect_code,quantity:.15}];
  Object.assign(fault,{total_time:1.5,deduction_time:.5,tt_ng:.15,actual_output:12.5,deductions,defects});
  Object.assign(fault.machine_lines[0],{machine_time_hours:1.5,deduction_time_hours:.5,ng_quantity:.15,actual_quantity:12.5,deductions,defects});
  const tables=['production_reports_temp','production_temp_machine_lines','production_temp_deductions','production_temp_defects','production_temp_machine_defects','activity_logs'];
  const counts=async()=>Promise.all(tables.map(async table=>Number((await db.query('SELECT COUNT(*) n FROM ??',[table]))[0][0].n)));
  const beforeFault=await counts();
  await db.query("CREATE TRIGGER can_runtime_audit_failure BEFORE INSERT ON activity_logs FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='CAN runtime injected audit failure'");
  let failed;
  try {failed=await submit(fault);}finally{await db.query('DROP TRIGGER can_runtime_audit_failure');}
  assert.equal(failed.status,500,JSON.stringify(failed.body));
  assert.deepEqual(await counts(),beforeFault,'all parent, machine, deduction, defect and audit writes roll back');
  const recovered=await success(fault);
  const [[recoveredLine]]=await db.query('SELECT machine_time_hours,deduction_time_hours,ng_quantity FROM production_temp_machine_lines WHERE temp_report_id=?',[recovered]);
  assert.deepEqual([Number(recoveredLine.machine_time_hours),Number(recoveredLine.deduction_time_hours),Number(recoveredLine.ng_quantity)],[1.5,.5,.15]);
  // Follow the non-zero deduction/NG fixture through approval and consumers.
  const recoveredDetail=await detail(recovered);
  const pendingEdit=await h.request('PUT','/api/production-temp/'+recovered,{token:state.workerToken,body:{...fault,note:'CAN deduction lifecycle',expected_updated_at:recoveredDetail.updated_at}});
  assert.equal(pendingEdit.status,200,JSON.stringify(pendingEdit.body));
  // A manager may correct need_fix reports, including external proposal review.
  // This active status must not bypass the same CAN identity and capacity locks.
  await db.query("UPDATE production_reports_temp SET status='need_fix' WHERE id=?",[recovered]);
  const needFix=await detail(recovered);
  const overlapPatch={...fault,work_date:date,shift:'A',machine_no:a.machine_no,machine_lines:[{...fault.machine_lines[0],machine_id:a.machine_lines[0].machine_id,machine_code:a.machine_lines[0].machine_code,participation_start_at:a.machine_lines[0].participation_start_at,participation_end_at:a.machine_lines[0].participation_end_at}],expected_updated_at:needFix.updated_at};
  const needFixConflict=await h.request('PUT','/api/production-temp/'+recovered,{token:state.managerToken,body:overlapPatch});
  assert.equal(needFixConflict.status,422,JSON.stringify(needFixConflict.body));
  assert.match(JSON.stringify(needFixConflict.body),/MACHINE_WORKER_LIMIT_EXCEEDED|chồng lấn/i);
  const unchangedNeedFix=await detail(recovered);
  assert.equal(unchangedNeedFix.updated_at,needFix.updated_at);
  assert.equal(unchangedNeedFix.status,'need_fix');
  const proposalPath='/api/production-temp/edit-proposals';
  const createProposal=await h.request('POST',proposalPath,{token:state.managerToken,body:{report_id:recovered,reason:'CAN synthetic proposal',proposed_data:overlapPatch}});
  assert.equal(createProposal.status,201,JSON.stringify(createProposal.body));
  const proposalId=createProposal.body.data.id;
  const review=token=>h.request('POST',proposalPath+'/'+proposalId+'/review',{token,body:{decision:'approve',status_after:'approved'}});
  const auditSnapshot=async()=>Promise.all([
    db.query('SELECT status,updated_at,note FROM production_reports_temp WHERE id=?',[recovered]),
    db.query('SELECT status FROM report_edit_proposals WHERE id=?',[proposalId]),
    db.query('SELECT COUNT(*) n FROM production_reports WHERE source_temp_id=?',[recovered]),
    db.query("SELECT COUNT(*) n FROM report_edit_logs WHERE report_type='temp' AND report_id=?",[recovered]),
    db.query("SELECT COUNT(*) n FROM report_versions WHERE report_type='temp' AND report_id=?",[recovered])
  ]);
  await h.createUser(db,{username:'can-proposal-outsider',role:'manager',processCodes:['EP']});
  const outsider=(await h.loginManagement('can-proposal-outsider','Passw0rd!x')).token;
  const initialProposalState=await auditSnapshot();
  const forbidden=await review(outsider);
  assert.equal(forbidden.status,403,JSON.stringify(forbidden.body));
  const overlapReview=await review(state.managerToken);
  assert.equal(overlapReview.status,422,JSON.stringify(overlapReview.body));
  assert.deepEqual(await auditSnapshot(),initialProposalState);
  const revise=proposed_data=>h.request('PUT',proposalPath+'/'+proposalId,{token:state.managerToken,body:{reason:'CAN proposal correction',proposed_data}});
  const validProposal={...fault,note:'CAN approved through proposal',expected_updated_at:unchangedNeedFix.updated_at};
  assert.equal((await revise({...validProposal,expected_updated_at:'2000-01-01 00:00:00'})).status,200);
  assert.equal((await review(state.managerToken)).status,409);
  assert.deepEqual(await auditSnapshot(),initialProposalState);
  assert.equal((await revise(validProposal)).status,200);
  await db.query("CREATE TRIGGER can_proposal_transition_failure BEFORE UPDATE ON report_edit_proposals FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='CAN synthetic proposal transition failure'");
  let failedProposal;
  try{failedProposal=await review(state.managerToken);}finally{await db.query('DROP TRIGGER can_proposal_transition_failure');}
  assert.equal(failedProposal.status,500,JSON.stringify(failedProposal.body));
  assert.deepEqual(await auditSnapshot(),initialProposalState,'edit, approval, version and proposal transition roll back together');
  const nonzeroApproval=await review(state.managerToken);
  assert.equal(nonzeroApproval.status,200,JSON.stringify(nonzeroApproval.body));
  assert.equal(nonzeroApproval.body.data.status,'approved');
  assert.equal((await review(state.managerToken)).status,409);
  const [[nonzero]]=await db.query('SELECT * FROM production_reports WHERE source_temp_id=?',[recovered]);
  assert.ok(nonzero);
  assert.deepEqual([Number(nonzero.total_time),Number(nonzero.actual_time),Number(nonzero.deduction_time),Number(nonzero.actual_output),Number(nonzero.tt_ok),Number(nonzero.tt_ng),Number(nonzero.standard_output)],[1.5,1,.5,12.5,12.35,.15,100]);
  const [[nonzeroLine]]=await db.query('SELECT *,CAST(participation_start_at AS CHAR) start_at,CAST(participation_end_at AS CHAR) end_at FROM production_report_machine_lines WHERE report_id=?',[nonzero.id]);
  assert.deepEqual([Number(nonzeroLine.machine_time_hours),Number(nonzeroLine.deduction_time_hours),Number(nonzeroLine.counted_output),Number(nonzeroLine.ok_quantity),Number(nonzeroLine.ng_quantity)],[1.5,.5,12.5,12.35,.15]);
  assert.equal(String(nonzeroLine.start_at).slice(0,19),fault.machine_lines[0].participation_start_at);
  assert.equal(String(nonzeroLine.end_at).slice(0,19),fault.machine_lines[0].participation_end_at);
  const [approvedDeductions]=await db.query('SELECT deduction_type_id,hours FROM production_report_deductions WHERE report_id=?',[nonzero.id]);
  assert.deepEqual(approvedDeductions.map(x=>[Number(x.deduction_type_id),Number(x.hours)]),[[Number(deduction.id),.5]]);
  const [approvedDefects]=await db.query('SELECT defect_type_id,quantity FROM production_report_defects WHERE report_id=?',[nonzero.id]);
  assert.deepEqual(approvedDefects.map(x=>[Number(x.defect_type_id),Number(x.quantity)]),[[Number(defect.id),.15]]);
  const scopedDashboard=await h.request('GET','/api/dashboard/summary?from='+rollbackDate+'&to='+date+'&process_id='+proc.id,{token:admin});
  assert.equal(scopedDashboard.status,200,JSON.stringify(scopedDashboard.body));
  const ds=scopedDashboard.body.data;
  assert.deepEqual([ds.approved_count,ds.total_ok,ds.total_ng],[4,50.3,.15]);
  assert.equal(ds.daily_summary.length,2);
  assert.equal(ds.deduction_hours,.5,'CAN dashboard deduction matches approved SQL accounting');
  assert.deepEqual(ds.shift_summary.map(x=>[x.shift,x.report_count,x.ok,x.ng]),[['A',4,50.3,.15]]);
  assert.deepEqual([ds.machine_performance.machine_count,ds.machine_performance.machine_line_count,ds.machine_performance.total_machine_hours,Math.round(ds.machine_performance.counted_output*100),Math.round(ds.machine_performance.total_ok*100),Math.round(ds.machine_performance.total_ng*100)],[2,4,4.5,5045,5030,15]);
  const machineTotals=ds.machine_summary.reduce((s,x)=>[s[0]+Number(x.machine_hours),s[1]+Math.round(Number(x.counted_output)*100),s[2]+Math.round(Number(x.ok)*100),s[3]+Math.round(Number(x.ng)*100)],[0,0,0,0]);
  assert.deepEqual(machineTotals,[4.5,5045,5030,15]);
  const workerTotals=ds.worker_summary.find(x=>Number(x.worker_id)===Number(nonzero.worker_id));
  assert.deepEqual([workerTotals.worker_hours,workerTotals.actual_output,workerTotals.planned_output],[4,50.45,400]);
  const fullExport=await h.request('GET','/api/reports/export-excel/company-data?date='+date+'&process_codes=CAN&fresh=1',{token:admin});
  assert.equal(fullExport.status,200,JSON.stringify(fullExport.body));
  const payload=fullExport.body.data;
  const reportIds=[...monthlyRows.map(x=>Number(x.id)),Number(nonzero.id)];
  const fullReports=payload.processes.CAN.reports.filter(x=>reportIds.includes(Number(x.id)));
  assert.equal(fullReports.length,4);
  assert.deepEqual(fullReports.reduce((sum,x)=>[sum[0]+Math.round(Number(x.actual_output)*100),sum[1]+Math.round(Number(x.tt_ok)*100),sum[2]+Math.round(Number(x.tt_ng)*100),sum[3]+Number(x.actual_time),sum[4]+Number(x.total_time),sum[5]+Number(x.deduction_time)],[0,0,0,0,0,0]),[5045,5030,15,4,4.5,.5]);
  // Exercise the real workbook reader and HTTP sync while the disposable server
  // is still alive. Machine aggregates are read-only; note is an allowed edit.
  if(process.env.KTC_CAN_WORKBOOK_FIXTURE){
    const os=require('node:os');
    const desktop=path.resolve(__dirname,'../../../desktop');
    const ExcelJS=require(path.join(desktop,'node_modules/exceljs'));
    const {buildProcessWorkbookLocal}=require(path.join(desktop,'electron/monthlyWorkbookLocal.cjs'));
    const {readExcelChanges}=require(path.join(desktop,'electron/excelDbSync.cjs'));
    const {WORKBOOK1_FORMS}=require(path.join(desktop,'electron/originalProcessExcelTemplate.cjs'));
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-can-sync-'));
    try {
      const file=path.join(dir,'CAN-month.xlsx');
      const built=await buildProcessWorkbookLocal({date,processCode:'CAN',payload:{...payload,processes:{CAN:{...payload.processes.CAN,reports:fullReports}}}});
      fs.writeFileSync(file,built.buffer);
      const wb=new ExcelJS.Workbook();await wb.xlsx.readFile(file);
      const sheet=wb.getWorksheet(WORKBOOK1_FORMS.CAN.sheet);
      const meta=JSON.parse(String(wb.getWorksheet('_KTC_SYNC').getCell('A1').value));
      const idCol=meta.columns.find(x=>x.key==='id').index;
      const noteCol=meta.columns.find(x=>x.key==='note');
      assert.ok(noteCol,'CAN workbook must expose its permitted note field');
      const baseline=await readExcelChanges(file,{readOnly:true});
      assert.equal(baseline.managed,true);
      assert.deepEqual(baseline.changes,[],'unchanged export must not request a mutation');
      let target;sheet.eachRow(row=>{if(Number(row.getCell(idCol).value)===Number(nonzero.id))target=row;});
      assert.ok(target);
      const note='CAN synthetic workbook import';
      target.getCell(noteCol.index).value=note;
      await wb.xlsx.writeFile(file);
      const parsed=await readExcelChanges(file,{readOnly:true});
      assert.equal(parsed.changes.length,1);
      const change=parsed.changes[0];
      assert.equal(change.id,Number(nonzero.id));
      assert.deepEqual(change.patch,{note});
      const snapshot=async()=>Promise.all([
        db.query('SELECT id,worker_id,process_id,source_temp_id,work_date,shift,machine_no,product_name,standard_output,standard_version_id,total_time,actual_time,deduction_time,actual_output,tt_ok,tt_ng FROM production_reports WHERE id IN (?) ORDER BY id',[reportIds]),
        db.query('SELECT * FROM production_report_machine_lines WHERE report_id IN (?) ORDER BY report_id,id',[reportIds]),
        db.query('SELECT * FROM production_report_defects WHERE report_id IN (?) ORDER BY report_id,id',[reportIds]),
        db.query('SELECT * FROM production_report_deductions WHERE report_id IN (?) ORDER BY report_id,id',[reportIds])
      ]).then(results=>results.map(x=>x[0]));
      const before=await snapshot();
      const imported=await h.request('POST','/api/production/excel-sync',{token:admin,body:{changes:parsed.changes}});
      assert.equal(imported.status,200,JSON.stringify(imported.body));
      assert.equal(imported.body.succeeded,1);
      assert.deepEqual(await snapshot(),before,'note import preserves identity, standards, accounting and children');
      const [[updated]]=await db.query('SELECT note FROM production_reports WHERE id=?',[nonzero.id]);
      assert.equal(updated.note,note);
      const replay=await h.request('POST','/api/production/excel-sync',{token:admin,body:{changes:parsed.changes}});
      assert.equal(replay.status,207,JSON.stringify(replay.body));
      assert.equal(replay.body.results[0].status,409);
      assert.deepEqual(await snapshot(),before);
      const [afterMonthRows]=await db.query('SELECT * FROM production_reports WHERE id IN (?) ORDER BY id',[reportIds]);
      const [month]=buildCommonProcessMonthlySummaries(afterMonthRows);
      assert.ok(month,'monthly summary must include approved CAN rows');
      assert.deepEqual([month.report_count,month.actual_output,month.tt_ok,month.tt_ng,month.actual_time,month.total_time,month.deduction_time,month.planned_output,month.score],[4,50.45,50.3,.15,4,4.5,.5,400,0]);
      assert.ok(Math.abs(month.percent-12.6125)<1e-9);
      console.log('CAN workbook import note, stale retry, immutable accounting and monthly Q6 verified');
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
  }
  // Pass the actual HTTP response to the Electron renderer in this isolated CI job.
  // No copied calculation snapshot, credentials or production data.
  if(process.env.KTC_CAN_WORKBOOK_FIXTURE){
    assert.equal(process.env.NODE_ENV,'test');
    assert.match(process.env.KTC_IT_DB_NAME,/^ktc_it_/);
    const [scoreRows]=await db.query('SELECT * FROM production_reports WHERE id IN (?) ORDER BY id',[reportIds]);
    const monthlySummaries=buildCommonProcessMonthlySummaries(scoreRows);
    assert.equal(monthlySummaries.reduce((n,x)=>n+x.report_count,0),reportIds.length);
    fs.writeFileSync(process.env.KTC_CAN_WORKBOOK_FIXTURE,JSON.stringify({payload:{...payload,processes:{CAN:{...payload.processes.CAN,reports:fullReports}}},reportIds,date,monthlySummaries}));
  }
  // Separate overnight approval after the original four-row accounting fixture.
  // A peer may take the same machine at the exact end, even in another shift.
  const handoff=make(1,nextDate+' 11:00:00',nextDate+' 12:00:00','overnight-adjacent',nextDate,'D');
  const handoffId=await success(handoff,peer);
  const nightApproval=await h.request('POST','/api/production-temp/approve-selected',{token:state.managerToken,body:{ids:[nightId,handoffId]}});
  assert.equal(nightApproval.status,200,JSON.stringify(nightApproval.body));
  const [nightRows]=await db.query('SELECT * FROM production_reports WHERE source_temp_id IN (?,?) ORDER BY source_temp_id',[nightId,handoffId]);
  assert.equal(nightRows.length,2);
  const savedNight=nightRows.find(r=>Number(r.source_temp_id)===nightId);
  const savedHandoff=nightRows.find(r=>Number(r.source_temp_id)===handoffId);
  const dateKey=v=>v instanceof Date?v.toISOString().slice(0,10):String(v).slice(0,10);
  assert.equal(dateKey(savedNight.work_date),nightDate);
  assert.equal(dateKey(savedHandoff.work_date),nextDate);
  assert.equal(savedNight.shift,'B');assert.equal(savedHandoff.shift,'D');
  await verify(savedNight.id,night,true);await verify(savedHandoff.id,handoff,true);
  const nightDetail=await detail(savedNight.id,true);
  assert.equal(dateKey(nightDetail.work_date),nightDate);
  for(const [day,shift] of [[nightDate,'B'],[nextDate,'D']]){
   const response=await h.request('GET','/api/dashboard/summary?from='+day+'&to='+day+'&process_id='+proc.id,{token:admin});
   assert.equal(response.status,200,JSON.stringify(response.body));
   const d=response.body.data;
   assert.deepEqual([d.approved_count,d.total_ok,d.total_ng,d.worker_performance.actual_worker_hours,d.machine_performance.total_machine_hours],[1,12.35,0,1,1]);
   assert.deepEqual(d.shift_summary.map(x=>[x.shift,x.report_count]),[[shift,1]]);
   assert.equal(dateKey(d.daily_summary[0].work_date),day);
  }
  const nightMonths=buildCommonProcessMonthlySummaries(nightRows);
  assert.equal(nightMonths.length,2);
  for(const [saved,day] of [[savedNight,nightDate],[savedHandoff,nextDate]]){
   const m=nightMonths.find(x=>Number(x.worker_id)===Number(saved.worker_id));
   assert.deepEqual([m.year_month,m.report_count,m.actual_output,m.actual_time,m.total_time,m.planned_output],[day.slice(0,7),1,12.35,1,1,100]);
   const x=await h.request('GET','/api/reports/export-excel/company-data?date='+day+'&process_codes=CAN&fresh=1',{token:admin});
   assert.equal(x.status,200,JSON.stringify(x.body));
   const row=x.body.data.processes.CAN.reports.find(r=>Number(r.id)===Number(saved.id));
   assert.ok(row);assert.equal(dateKey(row.work_date),day);
   if(process.env.KTC_CAN_WORKBOOK_FIXTURE){
    const desktop=path.resolve(__dirname,'../../../desktop');
    const ExcelJS=require(path.join(desktop,'node_modules/exceljs'));
    const {buildProcessWorkbookLocal}=require(path.join(desktop,'electron/monthlyWorkbookLocal.cjs'));
    const {WORKBOOK1_FORMS}=require(path.join(desktop,'electron/originalProcessExcelTemplate.cjs'));
    const book=new ExcelJS.Workbook();
    const built=await buildProcessWorkbookLocal({date:day,processCode:'CAN',payload:x.body.data});
    await book.xlsx.load(built.buffer);
    const sheet=book.getWorksheet(WORKBOOK1_FORMS.CAN.sheet);
    const meta=JSON.parse(String(book.getWorksheet('_KTC_SYNC').getCell('A1').value));
    const idColumn=meta.columns.find(c=>c.key==='id').index;
    let match;sheet.eachRow(r=>{if(Number(r.getCell(idColumn).value)===Number(saved.id))match=r;});
    assert.ok(match);assert.equal(dateKey(match.getCell('M').value),day);
   }
  }
  console.log('CAN owner rule: exact 12h overnight, cross-shift handoff and selected production date SQL/API/XLSX parity verified');
    console.log('CAN active policy: nonzero deduction and NG approval parity, daily/shift/worker/machine totals verified against SQL and dashboard');
});

test('Active EP: transfer, return, retry, contention, review and persistence',{skip:h.skipReason || (process.env.KTC_TEST_EP_PARTICIPATION!=='1' ? 'Dedicated EP-policy CI shard only' : false)},async()=>{
  assert.equal(process.env.NODE_ENV,'test');
  assert.equal(process.env.KTC_TEST_EP_PARTICIPATION,'1');
  assert.equal(require('../../domain/canParticipationActivation').EP_PARTICIPATION_WRITERS_READY,true);
  assert.equal(require('../../domain/canParticipationActivation').CAN_PARTICIPATION_WRITERS_READY,false);
  const db=state.db, date=h.vnDate(-2);
  const [[proc]]=await db.query("SELECT id FROM processes WHERE process_code='EP'");
  const [machines]=await db.query("SELECT id,machine_code FROM machines WHERE process_id=? AND machine_code LIKE 'SYNTH-EP-M%' ORDER BY machine_code",[proc.id]);
  assert.equal(machines.length,2);
  await h.createUser(db,{username:'ep-capacity-peer',role:'worker',workerCode:'EPPEER',processCodes:['EP']});
  const peer=(await h.loginWorker('EPPEER')).token;
  const make=(index,start,end,key,day=date,shift='A')=>{
    const machine=machines[index];
    const line={machine_id:machine.id,machine_code:machine.machine_code,product_code:'SYNTH-EP',
      participation_start_at:start,participation_end_at:end,machine_time_hours:1,actual_time_hours:1,deduction_time_hours:0,
      ok_quantity:12,ng_quantity:0,actual_quantity:12,defects:[],deductions:[],standard_output:100};
    return {process_id:proc.id,work_date:day,shift,operation_mode:'MACHINE',machine_no:machine.machine_code,product_name:'SYNTH-EP',
      total_time:1,actual_time:1,deduction_time:0,standard_output:100,tt_ok:12,tt_ng:0,actual_output:12,
      defects:[],deductions:[],machine_lines:[line],client_request_id:'ep-active-'+key};
  };
  const at=t=>date+' '+t+':00';
  const submit=(body,token=state.workerToken)=>h.submitReport(token,body);
  const success=async(body,token)=>{const r=await submit(body,token);assert.equal(r.status,201,JSON.stringify(r.body));return Number(r.body.id);};
  const detail=async(id,approved=false)=>{
    const r=await h.request('GET',(approved?'/api/production/':'/api/production-temp/')+id,{token:approved?state.managerToken:state.workerToken});
    assert.equal(r.status,200,JSON.stringify(r.body));return r.body.data;
  };
  const verify=async(id,body,approved=false)=>{
    const table=approved?'production_reports':'production_reports_temp',child=approved?'production_report_machine_lines':'production_temp_machine_lines',fk=approved?'report_id':'temp_report_id';
    const [[parent]]=await db.query('SELECT * FROM ?? WHERE id=?',[table,id]);
    const [lines]=await db.query('SELECT *,CAST(participation_start_at AS CHAR) AS start_at,CAST(participation_end_at AS CHAR) AS end_at FROM ?? WHERE ??=?',[child,fk,id]);
    assert.equal(lines.length,1);const line=lines[0],expected=body.machine_lines[0];
    assert.equal(String(line.start_at).slice(0,19),expected.participation_start_at);assert.equal(String(line.end_at).slice(0,19),expected.participation_end_at);
    assert.deepEqual([Number(parent.total_time),Number(parent.actual_time),Number(parent.deduction_time),Number(parent.actual_output),Number(line.machine_time_hours),Number(line.deduction_time_hours),Number(line.ok_quantity)],[1,1,0,12,1,0,12]);
    const api=await detail(id,approved);assert.equal(api.machine_lines.length,1);assert.ok(api.machine_lines[0].participation_start_at);assert.ok(api.machine_lines[0].participation_end_at);
    return {parent,line,api};
  };
  // A new active EP report must have a genuine bounded interval. Check
  // the HTTP boundary and absence of writes, not only the pure interval helper.
  const invalidIntervals=[
    make(0,at('08:00'),at('08:00'),'invalid-empty'),
    make(0,at('11:00'),at('08:00'),'invalid-reversed'),
    make(0,at('01:00'),at('14:00'),'invalid-too-long'),
    make(0,'not-a-date',at('10:00'),'invalid-malformed'),
    make(0,null,at('10:00'),'invalid-missing'),
    make(0,at('08:00'),at('10:00'),'invalid-selected-day',h.vnDate(-3))
  ];
  for(const invalid of invalidIntervals){
    const response=await submit(invalid);
    assert.equal(response.status,422,JSON.stringify(response.body));
    const [[count]]=await db.query('SELECT COUNT(*) n FROM production_reports_temp WHERE client_request_id=?',[invalid.client_request_id]);
    assert.equal(Number(count.n),0,'invalid EP interval must not persist a parent');
  }
  const a=make(0,at('08:00'),at('11:00'),'a'),b=make(1,at('11:00'),at('14:00'),'b'),c=make(0,at('14:00'),at('16:00'),'c');
  const id=await success(a);const bId=await success(b);const cId=await success(c);
  assert.equal(new Set([id,bId,cId]).size,3);
  const retry=await submit(a);assert.ok([200,201].includes(retry.status),JSON.stringify(retry.body));assert.equal(Number(retry.body.id),id);
  const changedRetry=await submit({...a,note:'different payload'});assert.equal(changedRetry.status,409,JSON.stringify(changedRetry.body));
  await verify(id,a);await verify(bId,b);await verify(cId,c);
  const denied=async(body,token)=>{const r=await submit(body,token);assert.equal(r.status,422,JSON.stringify(r.body));};
  await denied(make(1,at('09:00'),at('10:00'),'worker-overlap'));
  await denied(make(0,at('09:00'),at('10:00'),'machine-overlap'),peer);
  const race=await Promise.all([submit(make(0,at('16:00'),at('18:00'),'race-a')),submit(make(0,at('16:00'),at('18:00'),'race-b'),peer)]);
  assert.deepEqual(race.map(r=>r.status).sort((a,b)=>a-b),[201,422],JSON.stringify(race));
  const [raceRows]=await db.query("SELECT id FROM production_reports_temp WHERE client_request_id IN ('ep-active-race-a','ep-active-race-b')");
  assert.equal(raceRows.length,1,'losing admission leaves no parent');
  const edit=async(body)=>h.request('PUT','/api/production-temp/'+id,{token:state.workerToken,body:{...body,expected_updated_at:(await detail(id)).updated_at}});
  const conflicting=await edit({...a,machine_no:machines[1].machine_code,machine_lines:[{...b.machine_lines[0]}]});
  assert.equal(conflicting.status,422,JSON.stringify(conflicting.body));await verify(id,a);
  const edited=await edit({...a,note:'active EP edit'});assert.equal(edited.status,200,JSON.stringify(edited.body));await verify(id,a);
  // b starts exactly at a's end: a note-only edit must admit the stored interval.
  const adjacent=await edit({note:'stored-line adjacent handoff'});
  assert.equal(adjacent.status,200,JSON.stringify(adjacent.body));await verify(id,a);
  const reject=await h.request('POST','/api/production-temp/reject-selected',{token:state.managerToken,body:{ids:[id],reason:'EP runtime reject'}});
  assert.equal(reject.status,200,JSON.stringify(reject.body));assert.equal((await detail(id)).status,'rejected');
  const blocker=await success(make(0,at('08:00'),at('10:00'),'resubmit-blocker'),peer);
  // Exercise the actual stored-line path, not the explicit machine-line validator.
  const snapshotStored=async()=> {
    const [parent]=await db.query('SELECT * FROM production_reports_temp WHERE id=?',[id]);
    const [lines]=await db.query('SELECT * FROM production_temp_machine_lines WHERE temp_report_id=? ORDER BY id',[id]);
    const [versions]=await db.query("SELECT * FROM report_versions WHERE report_type='temp' AND report_id=? ORDER BY version_no",[id]);
    const [actions]=await db.query("SELECT * FROM report_action_logs WHERE report_type='temp' AND report_id=? ORDER BY id",[id]);
    return {parent,lines,versions,actions};
  };
  // Read the optimistic version BEFORE the snapshot. The detail endpoint
  // legitimately records VIEW actions; a failed mutation must not be blamed
  // for the test's own authenticated read.
  const storedVersion= (await detail(id)).updated_at;
  const editStored=body=>h.request('PUT','/api/production-temp/'+id,{token:state.workerToken,body:{...body,expected_updated_at:storedVersion}});
  const beforeStored=await snapshotStored();
  const blocked=await editStored({note:'must remain rejected'});
  assert.match(JSON.stringify(blocked.body),/MACHINE_WORKER_LIMIT_EXCEEDED|chồng lấn/i);
  assert.deepEqual(await snapshotStored(),beforeStored,'stored-line EP rejection leaves parent, lines, versions and actions unchanged');
  assert.equal(blocked.status,422,JSON.stringify(blocked.body));assert.equal(beforeStored.parent[0].status,'rejected');
  const release=await h.request('POST','/api/production-temp/reject-selected',{token:state.managerToken,body:{ids:[blocker],reason:'release test reservation'}});
  assert.equal(release.status,200,JSON.stringify(release.body));
  const invalidExplicit=await editStored({...a,machine_lines:[{...a.machine_lines[0],actual_time_hours:null}]});
  assert.equal(invalidExplicit.status,422,JSON.stringify(invalidExplicit.body));
  assert.match(JSON.stringify(invalidExplicit.body),/actual_time_hours/);
  assert.deepEqual(await snapshotStored(),beforeStored,'invalid explicit hours leave stored report unchanged');
  const resubmit=await editStored({note:'active EP resubmit'});assert.equal(resubmit.status,200,JSON.stringify(resubmit.body));await verify(id,a);
  const afterStored=await snapshotStored();
  assert.deepEqual(afterStored.lines,beforeStored.lines,'stored-line resubmit retains child identity, hours, deductions and historical standard');
  for(const field of ['total_time','actual_time','deduction_time','standard_output','tt_ok','tt_ng','actual_output']) assert.equal(afterStored.parent[0][field],beforeStored.parent[0][field],field);
  const approval=await h.request('POST','/api/production-temp/approve-selected',{token:state.managerToken,body:{ids:[id,bId,cId]}});
  assert.equal(approval.status,200,JSON.stringify(approval.body));
  const [[approved]]=await db.query('SELECT id FROM production_reports WHERE source_temp_id=?',[id]);assert.ok(approved);
  const saved=await verify(approved.id,a,true);
  for(const [tempId,expected] of [[bId,b],[cId,c]]){
    const [[row]]=await db.query('SELECT id FROM production_reports WHERE source_temp_id=?',[tempId]);
    assert.ok(row);await verify(row.id,expected,true);
  }
  const [[sum]]=await db.query('SELECT COUNT(*) n,SUM(actual_time) worker_hours,SUM(deduction_time) deductions,SUM(actual_output) output FROM production_reports WHERE source_temp_id IN (?,?,?)',[id,bId,cId]);
  assert.deepEqual([Number(sum.n),Number(sum.worker_hours),Number(sum.deductions),Number(sum.output)],[3,3,0,36]);
  const [[machineSum]]=await db.query('SELECT SUM(l.machine_time_hours) hours,SUM(l.counted_output) output FROM production_report_machine_lines l JOIN production_reports r ON r.id=l.report_id WHERE r.source_temp_id IN (?,?,?)',[id,bId,cId]);
  assert.deepEqual([Number(machineSum.hours),Number(machineSum.output)],[3,36]);
  await denied(make(0,at('09:00'),at('10:00'),'approved-overlap'),peer);
  const update=await h.request('PUT','/api/production/'+approved.id,{token:state.managerToken,body:{note:'active approved edit',reason:'EP runtime edit',expected_updated_at:saved.api.updated_at}});
  assert.equal(update.status,200,JSON.stringify(update.body));const after=await verify(approved.id,a,true);
  const restore=await h.request('POST','/api/production/'+approved.id+'/versions/'+update.body.version+'/restore',{token:state.managerToken,body:{reason:'EP runtime restore',expected_updated_at:after.api.updated_at}});
  assert.equal(restore.status,200,JSON.stringify(restore.body));await verify(approved.id,a,true);
  const nightDate=h.vnDate(-5),nextDate=h.vnDate(-4);
  const night=make(1,nightDate+' 23:00:00',nextDate+' 11:00:00','night',nightDate,'B');
  const nightId=await success(night);await verify(nightId,night);
  await denied(make(1,nextDate+' 00:00:00',nextDate+' 01:00:00','night-overlap',nextDate,'D'),peer);
  const handoff=make(1,nextDate+' 11:00:00',nextDate+' 12:00:00','handoff',nextDate,'D');
  const handoffId=await success(handoff,peer);
  const accepted=await h.request('POST','/api/production-temp/approve-selected',{token:state.managerToken,body:{ids:[nightId,handoffId]}});
  assert.equal(accepted.status,200,JSON.stringify(accepted.body));
  const [rows]=await db.query('SELECT * FROM production_reports WHERE source_temp_id IN (?,?)',[nightId,handoffId]);
  assert.equal(rows.length,2);
  const day=v=>v instanceof Date?v.toISOString().slice(0,10):String(v).slice(0,10);
  assert.equal(day(rows.find(r=>Number(r.source_temp_id)===nightId).work_date),nightDate);
  assert.equal(day(rows.find(r=>Number(r.source_temp_id)===handoffId).work_date),nextDate);
  const {buildCommonProcessMonthlySummaries}=require('../../services/maiDoMonthlySummary');
  const monthly=buildCommonProcessMonthlySummaries(rows);
  assert.equal(monthly.reduce((n,r)=>n+r.report_count,0),2);
  assert.equal(monthly.reduce((n,r)=>n+r.actual_output,0),24);
  // Fail at the audit INSERT, after parent and detail persistence in the same transaction.
  const rollbackDate=h.vnDate(-3);
  const fault=make(0,rollbackDate+' 08:00:00',rollbackDate+' 10:00:00','audit-fault',rollbackDate);
  const [[deduction]]=await db.query("SELECT id FROM deduction_types WHERE process_id=? AND status='active' ORDER BY id LIMIT 1",[proc.id]);
  const [[defect]]=await db.query("SELECT id,defect_code FROM defect_types WHERE process_id=? AND status='active' ORDER BY id LIMIT 1",[proc.id]);
  assert.ok(deduction&&defect);
  const deductions=[{deduction_type_id:deduction.id,hours:.5}],defects=[{defect_type_id:defect.id,defect_code:defect.defect_code,quantity:3}];
  Object.assign(fault,{total_time:1.5,deduction_time:.5,tt_ng:3,actual_output:15,deductions,defects});
  Object.assign(fault.machine_lines[0],{machine_time_hours:1.5,deduction_time_hours:.5,ng_quantity:3,actual_quantity:15,deductions,defects});
  // Keep the real middleware enabled. Hold one successful request's
  // independent finish audit behind a deterministic promise barrier.
  const auditService=require('../../services/auditService');
  const originalLogActivity=auditService.logActivity;
  let releaseAudit,observedAudit,finishAudit;
  const gate=new Promise(resolve=>{releaseAudit=resolve;});
  const observed=new Promise(resolve=>{observedAudit=resolve;});
  const completed=new Promise(resolve=>{finishAudit=resolve;});
  const priorNote='EP rollback isolation prior request';
  const priorPath='/api/production/'+approved.id;
  auditService.logActivity=async function(entry,...rest){
    if(entry.metadata?.path!==priorPath || entry.metadata?.body?.note!==priorNote)
      return originalLogActivity.call(this,entry,...rest);
    observedAudit({action:entry.action,entityType:entry.entityType,entityId:entry.entityId,
      requestId:entry.metadata.request_id,userId:entry.userId,transactionOwnership:rest.length?'explicit executor':'independent default executor'});
    try {await gate;return await originalLogActivity.call(this,entry,...rest);}
    finally {finishAudit();}
  };
  const tables=['production_reports_temp','production_temp_machine_lines','production_temp_deductions','production_temp_defects','production_temp_machine_defects','report_versions','report_action_logs','report_edit_logs'];
  const counts=async()=>Promise.all(tables.map(async table=>Number((await db.query('SELECT COUNT(*) n FROM ??',[table]))[0][0].n)));
  const activity=async()=> (await db.query("SELECT id,user_id,action,entity_type,entity_id,JSON_UNQUOTE(JSON_EXTRACT(metadata_json,'$.request_id')) request_id,JSON_UNQUOTE(JSON_EXTRACT(metadata_json,'$.clientRequestId')) client_request_id FROM activity_logs ORDER BY id"))[0];
  let failed;
  try {
    const priorDetail=await detail(approved.id,true);
    const prior=await h.request('PUT',priorPath,{token:state.managerToken,body:{note:priorNote,reason:'EP audit isolation fixture',expected_updated_at:priorDetail.updated_at}});
    assert.equal(prior.status,200,JSON.stringify(prior.body));
    const priorAudit=await observed;
    assert.ok(priorAudit.requestId,'prior request correlation');
    const beforeFault=await counts(),beforeActivity=await activity();
    // Only the semantic INSERT of this fault request is injected; independent
    // security/request audit remains enabled and must not be mistaken for it.
    await db.query("CREATE TRIGGER ep_runtime_audit_failure BEFORE INSERT ON activity_logs FOR EACH ROW BEGIN IF NEW.action='CREATE_REPORT' AND JSON_UNQUOTE(JSON_EXTRACT(NEW.metadata_json,'$.clientRequestId'))='ep-active-audit-fault' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='EP runtime injected audit failure'; END IF; END");
    try {failed=await submit(fault);}finally{await db.query('DROP TRIGGER ep_runtime_audit_failure');}
    assert.equal(failed.status,500,JSON.stringify(failed.body));
    assert.deepEqual(await counts(),beforeFault,'all parent, machine, deduction, defect and semantic audit/version writes roll back');
    const [[failedParent]]=await db.query('SELECT COUNT(*) n FROM production_reports_temp WHERE client_request_id=?',[fault.client_request_id]);
    assert.equal(Number(failedParent.n),0);
    releaseAudit();await completed;
    const afterActivity=await activity();
    const beforeIds=new Set(beforeActivity.map(row=>String(row.id)));
    const added=afterActivity.filter(row=>!beforeIds.has(String(row.id)));
    const failedRequestId=failed.headers.get('x-request-id');
    console.log('EP_ROLLBACK_AUDIT_DIAGNOSTIC',JSON.stringify({priorAudit,failedRequestId,added}));
    assert.equal(afterActivity.filter(row=>row.client_request_id===fault.client_request_id).length,0,'failed semantic activity must not persist');
    if(failedRequestId) assert.equal(afterActivity.filter(row=>row.request_id===failedRequestId).length,0,'failed HTTP 500 must not produce success activity');
    const priorRows=added.filter(row=>row.request_id===priorAudit.requestId);
    assert.equal(priorRows.length,1,'delayed valid prior activity survives rollback');
    assert.equal(priorRows[0].action,priorAudit.action);
    assert.equal(String(priorRows[0].entity_id),String(priorAudit.entityId));
    assert.equal(Number(priorRows[0].user_id),Number(priorAudit.userId));
    assert.ok(added.every(row=>row.request_id && row.request_id!==failedRequestId && ['CREATE','UPDATE','DELETE'].includes(row.action)),'only independent successful request audits may arrive after baseline');
    assert.deepEqual(afterActivity.filter(row=>beforeIds.has(String(row.id))),beforeActivity,'existing activity rows remain immutable');
  } finally {releaseAudit();auditService.logActivity=originalLogActivity;}
  const recovered=await success(fault);
  const [[recoveredLine]]=await db.query('SELECT machine_time_hours,deduction_time_hours,ng_quantity FROM production_temp_machine_lines WHERE temp_report_id=?',[recovered]);
  assert.deepEqual([Number(recoveredLine.machine_time_hours),Number(recoveredLine.deduction_time_hours),Number(recoveredLine.ng_quantity)],[1.5,.5,3]);
  // Follow the non-zero deduction/NG fixture through approval and consumers.
  const recoveredDetail=await detail(recovered);
  const pendingEdit=await h.request('PUT','/api/production-temp/'+recovered,{token:state.workerToken,body:{...fault,note:'EP deduction lifecycle',expected_updated_at:recoveredDetail.updated_at}});
  assert.equal(pendingEdit.status,200,JSON.stringify(pendingEdit.body));
  // A manager may correct need_fix reports, including external proposal review.
  // This active status must not bypass the same EP identity and capacity locks.
  await db.query("UPDATE production_reports_temp SET status='need_fix' WHERE id=?",[recovered]);
  const needFix=await detail(recovered);
  const overlapPatch={...fault,work_date:date,shift:'A',machine_no:a.machine_no,machine_lines:[{...fault.machine_lines[0],machine_id:a.machine_lines[0].machine_id,machine_code:a.machine_lines[0].machine_code,participation_start_at:a.machine_lines[0].participation_start_at,participation_end_at:a.machine_lines[0].participation_end_at}],expected_updated_at:needFix.updated_at};
  const needFixConflict=await h.request('PUT','/api/production-temp/'+recovered,{token:state.managerToken,body:overlapPatch});
  assert.equal(needFixConflict.status,422,JSON.stringify(needFixConflict.body));
  assert.match(JSON.stringify(needFixConflict.body),/MACHINE_WORKER_LIMIT_EXCEEDED|chồng lấn/i);
  const unchangedNeedFix=await detail(recovered);
  assert.equal(unchangedNeedFix.updated_at,needFix.updated_at);
  assert.equal(unchangedNeedFix.status,'need_fix');
  const proposalPath='/api/production-temp/edit-proposals';
  const createProposal=await h.request('POST',proposalPath,{token:state.managerToken,body:{report_id:recovered,reason:'EP synthetic proposal',proposed_data:overlapPatch}});
  assert.equal(createProposal.status,201,JSON.stringify(createProposal.body));
  const proposalId=createProposal.body.data.id;
  const review=token=>h.request('POST',proposalPath+'/'+proposalId+'/review',{token,body:{decision:'approve',status_after:'approved'}});
  const auditSnapshot=async()=>Promise.all([
    db.query('SELECT status,updated_at,note FROM production_reports_temp WHERE id=?',[recovered]),
    db.query('SELECT status FROM report_edit_proposals WHERE id=?',[proposalId]),
    db.query('SELECT COUNT(*) n FROM production_reports WHERE source_temp_id=?',[recovered]),
    db.query("SELECT COUNT(*) n FROM report_edit_logs WHERE report_type='temp' AND report_id=?",[recovered]),
    db.query("SELECT COUNT(*) n FROM report_versions WHERE report_type='temp' AND report_id=?",[recovered])
  ]);
  await h.createUser(db,{username:'ep-proposal-outsider',role:'manager',processCodes:['CAN']});
  const outsider=(await h.loginManagement('ep-proposal-outsider','Passw0rd!x')).token;
  const initialProposalState=await auditSnapshot();
  const forbidden=await review(outsider);
  assert.equal(forbidden.status,403,JSON.stringify(forbidden.body));
  const overlapReview=await review(state.managerToken);
  assert.equal(overlapReview.status,422,JSON.stringify(overlapReview.body));
  assert.deepEqual(await auditSnapshot(),initialProposalState);
  const revise=proposed_data=>h.request('PUT',proposalPath+'/'+proposalId,{token:state.managerToken,body:{reason:'EP proposal correction',proposed_data}});
  const validProposal={...fault,note:'EP approved through proposal',expected_updated_at:unchangedNeedFix.updated_at};
  assert.equal((await revise({...validProposal,expected_updated_at:'2000-01-01 00:00:00'})).status,200);
  assert.equal((await review(state.managerToken)).status,409);
  assert.deepEqual(await auditSnapshot(),initialProposalState);
  assert.equal((await revise(validProposal)).status,200);
  await db.query("CREATE TRIGGER ep_proposal_transition_failure BEFORE UPDATE ON report_edit_proposals FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='EP synthetic proposal transition failure'");
  let failedProposal;
  try{failedProposal=await review(state.managerToken);}finally{await db.query('DROP TRIGGER ep_proposal_transition_failure');}
  assert.equal(failedProposal.status,500,JSON.stringify(failedProposal.body));
  assert.deepEqual(await auditSnapshot(),initialProposalState,'edit, approval, version and proposal transition roll back together');
  const nonzeroApproval=await review(state.managerToken);
  assert.equal(nonzeroApproval.status,200,JSON.stringify(nonzeroApproval.body));
  assert.equal(nonzeroApproval.body.data.status,'approved');
  assert.equal((await review(state.managerToken)).status,409);
  const [[nonzero]]=await db.query('SELECT * FROM production_reports WHERE source_temp_id=?',[recovered]);
  assert.ok(nonzero);
  assert.deepEqual([Number(nonzero.total_time),Number(nonzero.actual_time),Number(nonzero.deduction_time),Number(nonzero.actual_output),Number(nonzero.tt_ok),Number(nonzero.tt_ng),Number(nonzero.standard_output)],[1.5,1,.5,15,12,3,100]);
  const [[nonzeroLine]]=await db.query('SELECT *,CAST(participation_start_at AS CHAR) start_at,CAST(participation_end_at AS CHAR) end_at FROM production_report_machine_lines WHERE report_id=?',[nonzero.id]);
  assert.deepEqual([Number(nonzeroLine.machine_time_hours),Number(nonzeroLine.deduction_time_hours),Number(nonzeroLine.counted_output),Number(nonzeroLine.ok_quantity),Number(nonzeroLine.ng_quantity)],[1.5,.5,15,12,3]);
  assert.equal(String(nonzeroLine.start_at).slice(0,19),fault.machine_lines[0].participation_start_at);
  assert.equal(String(nonzeroLine.end_at).slice(0,19),fault.machine_lines[0].participation_end_at);
  const [approvedDeductions]=await db.query('SELECT deduction_type_id,hours FROM production_report_deductions WHERE report_id=?',[nonzero.id]);
  assert.deepEqual(approvedDeductions.map(x=>[Number(x.deduction_type_id),Number(x.hours)]),[[Number(deduction.id),.5]]);
  const [approvedDefects]=await db.query('SELECT defect_type_id,quantity FROM production_report_defects WHERE report_id=?',[nonzero.id]);
  assert.deepEqual(approvedDefects.map(x=>[Number(x.defect_type_id),Number(x.quantity)]),[[Number(defect.id),3]]);
  const historicDay=h.vnDate(-8);
  const historic=make(0,historicDay+' 08:00:00',historicDay+' 09:00:00','legacy-history',historicDay);
  const historicId=await success(historic);
  await db.query('UPDATE production_temp_machine_lines SET participation_start_at=NULL,participation_end_at=NULL WHERE temp_report_id=?',[historicId]);
  await denied(make(0,historicDay+' 10:00:00',historicDay+' 11:00:00','legacy-unknown-conflict',historicDay),peer);
  const [[legacy]]=await db.query('SELECT participation_start_at,participation_end_at FROM production_temp_machine_lines WHERE temp_report_id=?',[historicId]);
  assert.equal(legacy.participation_start_at,null);assert.equal(legacy.participation_end_at,null);
  await h.createUser(db,{username:'ep-runtime-admin',role:'admin',processCodes:['EP']});
  const admin=(await h.loginManagement('ep-runtime-admin','Passw0rd!x')).token;
  const dashboard=await h.request('GET','/api/dashboard/summary?from='+rollbackDate+'&to='+date+'&process_id='+proc.id,{token:admin});
  assert.equal(dashboard.status,200,JSON.stringify(dashboard.body));
  const ds=dashboard.body.data;
  assert.deepEqual([ds.approved_count,ds.total_ok,ds.total_ng,ds.deduction_hours],[4,48,3,.5]);
  assert.deepEqual(ds.shift_summary.map(x=>[x.shift,x.report_count,x.ok,x.ng]),[['A',4,48,3]]);
  assert.equal(ds.daily_summary.length,2);
  assert.deepEqual([ds.machine_performance.machine_count,ds.machine_performance.machine_line_count,ds.machine_performance.total_machine_hours,ds.machine_performance.counted_output],[2,4,4.5,51]);
  const [scoreRows]=await db.query('SELECT * FROM production_reports WHERE source_temp_id IN (?,?,?,?)',[id,bId,cId,recovered]);
  const scores=buildCommonProcessMonthlySummaries(scoreRows);
  assert.equal(scores.reduce((n,r)=>n+r.report_count,0),4);
  assert.equal(scores.reduce((n,r)=>n+r.actual_output,0),51);
  assert.equal(scores.reduce((n,r)=>n+r.planned_output,0),400);
  const exp=await h.request('GET','/api/reports/export-excel/company-data?date='+date+'&process_codes=EP&fresh=1',{token:admin});
  assert.equal(exp.status,200,JSON.stringify(exp.body));
  const reportIds=scoreRows.map(r=>Number(r.id));
  const payload=exp.body.data, reports=payload.processes.EP.reports.filter(r=>reportIds.includes(Number(r.id)));
  assert.equal(reports.length,4);
  if(process.env.KTC_EP_ACTIVE_WORKBOOK_FIXTURE)fs.writeFileSync(process.env.KTC_EP_ACTIVE_WORKBOOK_FIXTURE,JSON.stringify({payload:{...payload,processes:{EP:{...payload.processes.EP,reports}}},reportIds,date,monthlySummaries:scores}));
  console.log('EP active proposal authorization, overlap, stale, rollback and approval; historical unknown and SQL/API accounting verified');
  const activation=require('../../domain/canParticipationActivation');
  assert.equal(activation.participationReady(7),true);assert.equal(activation.participationReady(60003),true);
  assert.equal(activation.participationReady(9),false);assert.equal(activation.participationReady(60005),false);
  console.log('EP active lifecycle, exact 12h overnight and cross-shift handoff verified');
});


test('XLBV mixed dashboard preserves zero and unavailable plan across approved scopes',opts,async()=>{
  assert.match(process.env.KTC_IT_DB_NAME,/^ktc_it_/);
  const db=state.db, date=h.vnDate(-11), missingDate=h.vnDate(-12);
  const [[xlbv]]=await db.query("SELECT id FROM processes WHERE process_code='XLBV'");
  const [[ep]]=await db.query("SELECT id FROM processes WHERE process_code='EP'");
  const actor=await h.createUser(db,{username:'xlbv-dashboard-mixed',role:'worker',workerCode:'DASHMIX',processCodes:['XLBV','EP']});
  const insert=async(table,process,day,ok,ng,output,product,status)=>{
    await db.query('INSERT INTO ?? (worker_id,process_id,work_date,shift,product_name,operation_mode,tt_ok,tt_ng,actual_output,actual_time,total_time,deduction_time,standard_output,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[table,actor.workerId,process,day,'A',product,'MANUAL',ok,ng,output,2,2,0,80,status]);
  };
  await insert('production_reports',xlbv.id,date,0,0,0,'DASH-ZERO','approved');
  await insert('production_reports',ep.id,date,90,3,93,'DASH-EP','approved');
  await insert('production_reports_temp',xlbv.id,date,999,0,999,'DASH-PENDING','pending');
  await insert('production_reports_temp',xlbv.id,date,998,0,998,'DASH-REJECTED','rejected');
  await insert('production_reports',xlbv.id,missingDate,1.5,0,1.5,'DASH-INVALID','approved');
  const get=async(day,process)=>{const res=await h.request('GET','/api/dashboard/summary?from='+day+'&to='+day+(process?'&process_id='+process:''),{token:state.managerToken});assert.equal(res.status,200,JSON.stringify(res.body));return res.body.data;};
  const d=await get(date);
  assert.deepEqual([d.approved_count,d.total_ok,d.total_ng],[2,90,3]);
  assert.deepEqual([d.worker_performance.actual_worker_hours,d.worker_performance.earned_standard_hours,d.worker_performance.efficiency_percent],[4,null,null]);
  const w=d.worker_summary.find(x=>x.worker_code==='DASHMIX');assert.ok(w);assert.deepEqual([w.actual_output,w.planned_output,w.completion_percent],[93,null,null]);
  const xp=d.plan_summary.find(x=>x.process_id===xlbv.id),epPlan=d.plan_summary.find(x=>x.process_id===ep.id);
  assert.deepEqual([xp.planned_quantity,xp.planned_minutes,xp.plan_count],[null,null,null]);
  assert.deepEqual([epPlan.planned_quantity,epPlan.planned_minutes,epPlan.plan_count],[160,120,1]);
  const z=d.product_summary.find(x=>x.product_code==='DASH-ZERO');assert.deepEqual([z.quantity,z.ok,z.ng,z.planned_quantity],[0,0,0,null]);
  const k=d.product_summary.find(x=>x.product_code==='DASH-EP');assert.deepEqual([k.quantity,k.planned_quantity],[93,160]);
  assert.deepEqual([d.daily_summary[0].ok,d.daily_summary[0].ng,d.shift_summary[0].ok,d.shift_summary[0].ng],[90,3,90,3]);
  const only=await get(date,xlbv.id);assert.deepEqual([only.total_ok,only.total_ng,only.worker_summary[0].actual_output],[0,0,0]);
  const invalid=await get(missingDate,xlbv.id);assert.deepEqual([invalid.total_ok,invalid.worker_summary[0].actual_output,invalid.product_summary[0].quantity],[null,null,null]);
  console.log('XLBV_MIXED_DASHBOARD_PASS');
});

test('XLBV v1 new submission rejects missing or invalid mapping and stores server snapshot',opts,async()=>{
 const body=await h.manualReportBody(state.db,{processCode:'XLBV',workDate:h.vnDate(-5),shift:'D',actualHours:3,deductionHours:0,ok:10,ng:0,productCode:'SYNTH-XLBV',standardOutput:100});
 const [[before]]=await state.db.query('SELECT COUNT(*) n FROM production_reports_temp');
 for(const extra of [{},{xlbv_mapping_v1:{version:'xlbv-v1',classification:'DIRECT',eligibleHours:4}}]){
  const result=await h.submitReport(state.workerToken,{...body,extra_data:extra});assert.equal(result.status,422,JSON.stringify(result.body));
 }
 const [[after]]=await state.db.query('SELECT COUNT(*) n FROM production_reports_temp');assert.equal(Number(after.n),Number(before.n));
 const result=await h.submitReport(state.workerToken,{...body,extra_data:{xlbv_mapping_v1:{version:'xlbv-v1',classification:'DIRECT',eligibleHours:2,maxReportHours:999,trainingFactor:0,hourlyRate:999}}});assert.equal(result.status,201,JSON.stringify(result.body));
 const [[row]]=await state.db.query('SELECT * FROM production_reports_temp WHERE id=?',[result.body.id]);
 const m=(typeof row.extra_data==='string'?JSON.parse(row.extra_data):row.extra_data).xlbv_mapping_v1;
 assert.equal(m.maxReportHours,12);assert.equal(m.trainingFactor,Number(row.training_percent_snapshot)/100);assert.equal(m.hourlyRate,Number(row.standard_output));assert.equal(m.eligibleHours,2);
});

test('XLBV mapped dashboard independent oracle for classification zero legacy and duplicate children',opts,async()=>{
 const db=state.db,day=h.vnDate(-13);
 const [[proc]]=await db.query("SELECT id FROM processes WHERE process_code='XLBV'");
 const actor=await h.createUser(db,{username:'xlbv-oracle',role:'worker',workerCode:'XORACLE',processCodes:['XLBV']});
 const legacy=await h.createUser(db,{username:'xlbv-oracle-old',role:'worker',workerCode:'XOLD',processCodes:['XLBV']});
 const add=async(worker,classification,L,output,product)=>{
  const m={version:'xlbv-v1',classification,workerHours:5,eligibleHours:L,trainingFactor:.5,hourlyRate:100,output,ok:output,ng:0,maxReportHours:12,description:classification==='DIRECT'?null:'support'};
  const [r]=await db.query("INSERT INTO production_reports (worker_id,process_id,work_date,shift,product_name,operation_mode,tt_ok,tt_ng,actual_output,actual_time,total_time,deduction_time,standard_output,training_percent_snapshot,status,extra_data) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",[worker,proc.id,day,'A',product,'MANUAL',output,0,output,5,5,0,100,50,'approved',classification?JSON.stringify({xlbv_mapping_v1:m}):null]);return r.insertId;
 };
 const id=await add(actor.workerId,'DIRECT',4,190,'ORACLE-DIRECT');
 await add(actor.workerId,'INDIRECT',0,30,'ORACLE-INDIRECT');
 await add(actor.workerId,'OUTSIDE',0,40,'ORACLE-OUTSIDE');
 await add(actor.workerId,'DIRECT',0,0,'ORACLE-ZERO');
 await add(legacy.workerId,null,0,10,'ORACLE-OLD');
 // Two child machine lines must not multiply a manual XLBV parent in dashboard aggregates.
 for(const machine of ['ORACLE-M1','ORACLE-M2']) await db.query('INSERT INTO production_report_machine_lines (report_id,machine_code,product_code,ok_quantity,ng_quantity,counted_output) VALUES (?,?,?,?,?,?)',[id,machine,'ORACLE-DIRECT',190,0,190]);
 const [rows]=await db.query("SELECT * FROM production_reports WHERE worker_id=? AND work_date=? AND status='approved'",[actor.workerId,day]);
 const {buildCommonProcessMonthlySummaries}=require('../../services/maiDoMonthlySummary');
 const [api]=buildCommonProcessMonthlySummaries([...rows,rows.find(r=>Number(r.id)===Number(id))]);
 assert.deepEqual([api.actual_output,api.planned_output,api.percent,api.score],[260,200,95,20]);
 const res=await h.request('GET','/api/dashboard/summary?from='+day+'&to='+day+'&process_id='+proc.id,{token:state.managerToken});
 assert.equal(res.status,200,JSON.stringify(res.body));const d=res.body.data;
 const w=d.worker_summary.find(r=>r.worker_code==='XORACLE'),old=d.worker_summary.find(r=>r.worker_code==='XOLD');
 assert.deepEqual([w.actual_output,w.planned_output,w.completion_percent,w.score],[260,200,95,20]);
 assert.equal(w.report_count,4);
 assert.deepEqual([d.approved_count,d.total_ok,d.total_ng],[5,270,0]);
 const direct=d.product_summary.find(r=>r.product_code==='ORACLE-DIRECT');assert.deepEqual([direct.quantity,direct.ok,direct.ng,direct.report_count],[190,190,0,1]);
 assert.deepEqual([old.planned_output,old.completion_percent,old.score],[null,null,null]);
 const m=d.xlbv_monthly_summary.find(r=>r.worker_id===actor.workerId);
 assert.deepEqual([m.E4,m.F4,m.G4,m.H4],[200,190,.95,20]);
 assert.deepEqual(m.hours,{DIRECT:10,INDIRECT:5,OUTSIDE:5});
 assert.deepEqual([d.xlbv_summary.E4,d.xlbv_summary.H4],[null,null]);
 const products=Object.fromEntries(d.product_summary.map(r=>[r.product_code,r.planned_quantity]));
 assert.deepEqual(['ORACLE-DIRECT','ORACLE-INDIRECT','ORACLE-OUTSIDE','ORACLE-ZERO','ORACLE-OLD'].map(k=>products[k]),[200,null,null,0,null]);
 console.log('XLBV_DASHBOARD_INDEPENDENT_ORACLE_PASS');
});

test('SX3 approved operational oracle across monthly API dashboard and common Excel rows',opts,async()=>{
 const db=state.db,day=h.vnDate(-14);
 const [[proc]]=await db.query("SELECT id FROM processes WHERE process_code='SX3'");
 const actor=await h.createUser(db,{username:'sx3-oracle',role:'worker',workerCode:'SXORACLE',processCodes:['SX3']});
 const add=async(table,status,product,output,ok,ng,hours,rate)=>{
  const [r]=await db.query('INSERT INTO ?? (worker_id,process_id,work_date,shift,product_name,operation_mode,tt_ok,tt_ng,actual_output,actual_time,total_time,deduction_time,standard_output,training_percent_snapshot,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[table,actor.workerId,proc.id,day,'A',product,'MANUAL',ok,ng,output,hours,hours,0,rate,100,status]);return r.insertId;
 };
 const id=await add('production_reports','approved','SX-ORACLE',93,90,3,2,80);
 await add('production_reports','approved','SX-ZERO',0,0,0,0,80);
 await add('production_reports_temp','pending','SX-PENDING',999,999,0,5,100);
 for(const machine of ['SX-M1','SX-M2'])await db.query('INSERT INTO production_report_machine_lines (report_id,machine_code,product_code,ok_quantity,ng_quantity,counted_output) VALUES (?,?,?,?,?,?)',[id,machine,'SX-ORACLE',90,3,93]);
 const [rows]=await db.query("SELECT * FROM production_reports WHERE worker_id=? AND work_date=?",[actor.workerId,day]);
 const {buildCommonProcessMonthlySummaries}=require('../../services/maiDoMonthlySummary');
 const [api]=buildCommonProcessMonthlySummaries([...rows,rows[0]]);
 assert.deepEqual([api.report_count,api.actual_output,api.tt_ok,api.tt_ng,api.actual_time,api.score],[2,93,90,3,2,null]);
 const res=await h.request('GET','/api/dashboard/summary?from='+day+'&to='+day+'&process_id='+proc.id,{token:state.managerToken});
 assert.equal(res.status,200,JSON.stringify(res.body));const d=res.body.data;
 assert.deepEqual([d.approved_count,d.total_ok,d.total_ng,d.worker_performance.actual_worker_hours],[2,90,3,2]);
 const product=d.product_summary.find(r=>r.product_code==='SX-ORACLE');assert.deepEqual([product.quantity,product.ok,product.ng],[93,90,3]);
 const {buildCommonProcessExcelRowValues}=require('../../services/commonProcessExcelRowValues');
 const row=rows.find(r=>Number(r.id)===Number(id));
 const excel=r=>buildCommonProcessExcelRowValues({...r,process_code:'SX3'},[],[],0);
 const cells=excel(row);assert.deepEqual([cells[7],cells.at(-2),cells.at(-1)],[2,90,3]);
 const zero=excel({...row,actual_output:0,tt_ok:0,tt_ng:0,actual_time:0,total_time:0});assert.deepEqual([zero.at(-2),zero.at(-1)],[0,0]);
 const missing=excel({...row,actual_output:null,tt_ok:null,tt_ng:null,standard_output:null});assert.deepEqual([missing.at(-2),missing.at(-1)],[null,null]);
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),ExcelJS=require('exceljs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'sx3-roundtrip-'));
 try{
  const {buildCommonProcessMonthlyWorkbook}=require('../../services/commonProcessMonthlyExcelService');
  const children=(await db.query('SELECT * FROM production_report_machine_lines WHERE report_id=?',[id]))[0];
  const input=rows.map(r=>({...r,process_code:'SX3',worker_code:'SXORACLE',machineLines:Number(r.id)===Number(id)?children:[]}));
  const file=path.join(root,'sx3.xlsx');
  const result=await buildCommonProcessMonthlyWorkbook([...input,input[0],{...input[0],id:999999,status:'pending',actual_output:999}],day.slice(0,7),{persistence:{getMonthlyTarget:()=>({folder:root,filePath:file,fileName:'sx3.xlsx',metadataPath:file+'.json'})}});
  assert.equal(result.reportCount,2);
  const wb=new ExcelJS.Workbook();await wb.xlsx.readFile(result.archivePath);
  const sh=wb.getWorksheet('SẢN XUẤT 3');assert.ok(sh);
  const data=[sh.getRow(3),sh.getRow(4)];
  assert.deepEqual(data.map(r=>[r.getCell(29).value,r.getCell(33).value,r.getCell(34).value,r.getCell(8).value]),[[93,90,3,2],[0,0,0,0]]);
  assert.equal(data[0].getCell(32).value,80);
  const legacy=await buildCommonProcessMonthlyWorkbook([{...input[0],actual_output:null,tt_ok:null,tt_ng:null,actual_time:null,total_time:null,standard_output:null}],day.slice(0,7),{persistence:{getMonthlyTarget:()=>({folder:root,filePath:file,fileName:'sx3.xlsx',metadataPath:file+'.json'})}});
  const old=new ExcelJS.Workbook();await old.xlsx.readFile(legacy.archivePath);const r=old.getWorksheet('SẢN XUẤT 3').getRow(3);
  assert.deepEqual([8,29,32,33,34].map(c=>r.getCell(c).value),[null,null,null,null,null]);
  console.log('SX3_WORKBOOK_ROUNDTRIP_PASS');
 }finally{await fs.rm(root,{recursive:true,force:true});}
 console.log('SX3_OPERATIONAL_ORACLE_PASS');
});

test('Task12 all nine approved Dashboard scopes independent quantity oracle',opts,async()=>{
 const db=state.db,day=h.vnDate(-25);
 const codes=['GC','MAI','DO','K1','K2','CAN','EP','XLBV','SX3'];
 const [processes]=await db.query('SELECT id,process_code FROM processes WHERE process_code IN (?)',[codes]);
 assert.equal(processes.length,9);
 const admin=await h.createUser(db,{username:'task12-admin',role:'admin'});
 const manager=await h.createUser(db,{username:'task12-manager',role:'manager',processCodes:['GC']});
 const adminToken=(await h.loginManagement('task12-admin',admin.password)).token;
 const managerToken=(await h.loginManagement('task12-manager',manager.password)).token;
 const get=async(token,id)=>h.request('GET','/api/dashboard/summary?from='+day+'&to='+day+(id?'&process_id='+id:''),{token});
 for(const p of processes){
   const code=p.process_code;
   const actor=await h.createUser(db,{username:'task12-'+code.toLowerCase(),role:'worker',workerCode:'T12'+code,processCodes:[code]});
   const add=async(table,status,ok,ng,output,extra=null)=>{
     const [r]=await db.query('INSERT INTO ?? (worker_id,process_id,work_date,shift,product_name,operation_mode,tt_ok,tt_ng,actual_output,actual_time,total_time,deduction_time,standard_output,training_percent_snapshot,status,extra_data) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[table,actor.workerId,p.id,day,'A','T12-'+code,'MANUAL',ok,ng,output,2,2,0,100,50,status,extra]);return r.insertId;
   };
   const parent=await add('production_reports','approved',900,99,999);
   const id=await add('production_reports','approved',90,10,100,JSON.stringify({split_from_report_id:parent}));
   await add('production_reports_temp','pending',900,99,999);
   await add('production_reports','deleted',900,99,999);
   if(!['CAN','EP','XLBV','SX3'].includes(code)){
     const [machines]=await db.query('SELECT id,machine_code FROM machines WHERE process_id=? LIMIT 1',[p.id]);
     if(machines.length)await db.query('INSERT INTO production_report_machine_lines (report_id,machine_id,machine_code,product_code,machine_time_hours,standard_output,maximum_output,counted_output,ok_quantity,ng_quantity) VALUES (?,?,?,?,?,?,?,?,?,?)',[id,machines[0].id,machines[0].machine_code,'T12-'+code,2,100,200,100,90,10]);
   }
   const response=await get(adminToken,p.id);
   assert.equal(response.status,200,code+JSON.stringify(response.body));
   const d=response.body.data;
   assert.deepEqual([d.approved_count,d.total_ok,d.total_ng],[1,90,10],code);
   const w=d.worker_summary.find(r=>r.worker_code==='T12'+code);
   assert.ok(w,code);assert.equal(w.actual_output,100,code);
   const expectedPlan=['CAN','EP'].includes(code)?200:code==='XLBV'?null:100;
   assert.equal(w.planned_output,expectedPlan,code+' worker plan');
   assert.equal(w.worker_hours,2,code+' worker hours');
   assert.equal(w.completion_percent,expectedPlan===null?null:10000/expectedPlan,code+' worker completion');
   assert.equal(d.worker_performance.actual_worker_hours,2,code+' headline worker hours');
   const plan=d.plan_summary.find(x=>Number(x.process_id)===Number(p.id));
   assert.ok(plan,code+' plan row');assert.equal(plan.planned_quantity,expectedPlan,code+' process plan');
   if(['CAN','EP'].includes(code))assert.equal(d.deduction_hours,0,code+' zero deduction');
   const query='date_from='+day+'&date_to='+day+'&process_id='+p.id;
   const monthly=await h.request('GET','/api/production?'+query+'&monthly_worker_summary=1',{token:adminToken});
   assert.equal(monthly.status,200,code+JSON.stringify(monthly.body));
   const summaryKey=code==='GC'?'gc_monthly_summary':['MAI','DO'].includes(code)?'mai_do_monthly_summary':['K1','K2'].includes(code)?'inspection_monthly_summary':'common_process_monthly_summary';
   const m=monthly.body[summaryKey].find(x=>Number(x.worker_id)===Number(actor.workerId)&&x.process_code===code);
   assert.ok(m,code+' monthly summary');
   assert.deepEqual([m.report_count,m.actual_output,m.planned_output,m.percent,m.score],[1,100,expectedPlan,expectedPlan===null?null:10000/expectedPlan,['XLBV','SX3'].includes(code)?null:['CAN','EP'].includes(code)?0:25],code+' monthly oracle');
   if(code==='GC'){
     assert.deepEqual([m.worker_hours,m.worker_deduction_hours],[2,0]);
     assert.equal(w.score,25);
   }else{
     assert.deepEqual([m.tt_ok,m.tt_ng,m.actual_time,m.deduction_time],[90,10,2,0],code+' saved monthly accounting');
   }
   if(code==='XLBV')assert.equal(w.score,null);
   if(code==='SX3')assert.ok(w.score==null,'SX3 score not activated');
   assert.deepEqual([d.daily_summary[0].ok,d.shift_summary[0].ng],[90,10],code);
   const product=d.product_summary.find(r=>r.product_code==='T12-'+code);
   if(product)assert.deepEqual([product.quantity,product.ok,product.ng],[100,90,10],code);
 }
 const all=await get(adminToken);
 assert.equal(all.status,200,JSON.stringify(all.body));
 assert.equal(all.body.data.approved_count,9);
 assert.equal(all.body.data.process_summary.length,9);
 assert.equal(all.body.data.total_ok,null,'mixed kg and pieces cannot be summed');
 const scoped=await get(managerToken);
 assert.equal(scoped.status,200,JSON.stringify(scoped.body));
 assert.equal(scoped.body.data.approved_count,1);
 assert.deepEqual(scoped.body.data.process_summary.map(r=>r.process_code),['GC']);
 const forbidden=await get(managerToken,processes.find(p=>p.process_code==='EP').id);
 assert.equal(forbidden.status,404);
 console.log('TASK12_NINE_PROCESS_SCOPE_ORACLE_PASS');
});

test('Task12 physical machine accounting across nine process scopes',opts,async()=>{
 const db=state.db,day=h.vnDate(-26),unknownDay=h.vnDate(-27),zeroDay=h.vnDate(-28);
 const codes=['GC','MAI','DO','K1','K2','CAN','EP','XLBV','SX3'];
 const [processes]=await db.query('SELECT id,process_code FROM processes WHERE process_code IN (?)',[codes]);
 assert.equal(processes.length,9);
 const admin=await h.createUser(db,{username:'task12-physical-admin',role:'admin'});
 const token=(await h.loginManagement(admin.username,admin.password)).token;
 const get=async(date,id)=>{const res=await h.request('GET','/api/dashboard/summary?from='+date+'&to='+date+(id?'&process_id='+id:''),{token});assert.equal(res.status,200,JSON.stringify(res.body));return res.body.data;};
 let expectedMixed=0,expectedLineDeductions=0;
 for(const p of processes){
   const code=p.process_code;
   const actor=await h.createUser(db,{username:'task12-physical-'+code.toLowerCase(),role:'worker',workerCode:'T12P'+code,processCodes:[code]});
   const insert=async(date,status='approved',mode='MANUAL')=>{
     const [row]=await db.query('INSERT INTO production_reports (worker_id,process_id,work_date,shift,product_name,operation_mode,tt_ok,tt_ng,actual_output,actual_time,total_time,deduction_time,standard_output,training_percent_snapshot,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[actor.workerId,p.id,date,'A','T12P-'+code,mode,90,10,100,2,3,1,100,50,status]);return row.insertId;
   };
   if(['K1','XLBV','SX3'].includes(code)){
     await insert(day);
     const d=await get(day,p.id);
     assert.deepEqual([d.machine_performance.machine_count,d.machine_performance.total_machine_hours,d.machine_summary.length],[0,0,0],code+' manual process has no machine accounting');
     assert.equal(d.worker_performance.actual_worker_hours,2,code);
     assert.equal(d.machine_performance.saved_line_deduction_hours,null,code+' no machine-line deduction applicable');
     continue;
   }
   if(code==='K2')await db.query("INSERT INTO machines (process_id,machine_code,machine_name,status) VALUES (?,?,?,'active') ON DUPLICATE KEY UPDATE status='active'",[p.id,'IT-T12-K2','Synthetic K2 machine']);
   const [machines]=await db.query('SELECT id,machine_code FROM machines WHERE process_id=? ORDER BY id LIMIT 1',[p.id]);
   assert.ok(machines.length,code+' machine master fixture');
   const machine=machines[0];
   const line=async(id,hours,deduction,eventId=null)=>db.query('INSERT INTO production_report_machine_lines (report_id,machine_id,machine_code,product_code,machine_time_hours,deduction_time_hours,standard_output,maximum_output,counted_output,ok_quantity,ng_quantity,machine_event_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',[id,machine.id,machine.machine_code,'T12P-'+code,hours,deduction,100,400,100,90,10,eventId]);
   if(code==='GC'){
     for(const [date,cut,net] of [[day,.5,7.5],[unknownDay,null,null],[zeroDay,0,8]]){
       const [event]=await db.query('INSERT INTO machine_production_events (process_id,machine_id,machine_code,product_code,work_date,shift,physical_ok_quantity,physical_ng_quantity,physical_counted_output,physical_total_output,machine_time_hours,physical_deduction_hours,maximum_output,standard_output,status,created_by,exclude_kqd_from_tt_snapshot) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[p.id,machine.id,machine.machine_code,'T12P-GC',date,'A',90,10,100,100,8,cut,800,100,'approved',admin.userId,0]);
       await line(await insert(date,'approved','MACHINE'),3,1,event.insertId);
       await line(await insert(date,'approved','MACHINE'),4,1,event.insertId);
       const d=await get(date,p.id),mp=d.machine_performance;
       assert.deepEqual([mp.gross_machine_hours,mp.physical_deduction_hours,mp.net_machine_hours,mp.total_machine_hours,mp.machine_line_count,mp.counted_output],[8,cut,net,net,1,100],code+' event identity '+date);
       assert.deepEqual(d.machine_summary.map(x=>[x.run_count,x.machine_hours,x.counted_output,x.saved_line_deduction_hours]),[[1,net,100,null]],code+' linked worker deductions never become physical line deductions');
       assert.equal(mp.saved_line_deduction_hours,null);
     }
     expectedMixed+=7.5;
   }else{
     await line(await insert(day,'approved','MACHINE'),4,.5);
     await line(await insert(day,'deleted','MACHINE'),9,3);
     await line(await insert(zeroDay,'approved','MACHINE'),0,0);
     await line(await insert(unknownDay,'approved','MACHINE'),4,0);
     const d=await get(day,p.id);
     assert.deepEqual([d.machine_performance.machine_count,d.machine_performance.machine_line_count,d.machine_performance.total_machine_hours,d.machine_performance.counted_output],[1,1,4,100],code+' saved physical line hours');
     assert.deepEqual(d.machine_summary.map(x=>[x.run_count,x.machine_hours,x.counted_output,x.saved_line_deduction_hours]),[[1,4,100,.5]],code);
     assert.equal(d.machine_performance.saved_line_deduction_hours,.5,code+' machine line deduction independent of worker deduction 1');
     const zero=await get(zeroDay,p.id);
     assert.equal(zero.machine_performance.total_machine_hours,0,code+' zero hours retained');
     assert.equal(zero.machine_performance.saved_line_deduction_hours,0,code+' explicit zero line deduction');
     const unknown=await get(unknownDay,p.id);
     assert.equal(unknown.machine_performance.total_machine_hours,4,code+' stored line hours independent of zero deduction');
     assert.equal(unknown.machine_performance.saved_line_deduction_hours,0,code);
     expectedLineDeductions+=.5;
     expectedMixed+=4;
   }
 }
 const mixed=await get(day);
 assert.equal(mixed.machine_performance.total_machine_hours,expectedMixed,'mixed scope includes event and non-GC line hours once');
 assert.equal(mixed.machine_summary.reduce((sum,row)=>sum+row.machine_hours,0),expectedMixed);
 assert.equal(mixed.machine_performance.saved_line_deduction_hours,expectedLineDeductions,'mixed stored line deductions exclude GC linked worker deductions');
 const unknown=await get(unknownDay);
 assert.equal(unknown.machine_performance.total_machine_hours,null,'mixed scope propagates unknown physical event deduction');
 assert.equal(unknown.machine_performance.saved_line_deduction_hours,0,'known zero non-GC line deductions remain separate from unknown GC physical deductions');
 console.log('TASK12_PHYSICAL_MACHINE_ORACLE_PASS');
});

test('Task13 six workbook API Dashboard XLSX repeat export oracle',opts,async()=>{
 const db=state.db,codes=['GC','MAI','DO','XLBV','EP','CAN'];
 const day=h.vnDate(-25).slice(0,7)+'-03',next=day.slice(0,7)+'-04';
 const desktop=path.resolve(__dirname,'../../../desktop');
 const ExcelJS=require(path.join(desktop,'node_modules/exceljs'));
 const {buildProcessWorkbookLocal}=require(path.join(desktop,'electron/monthlyWorkbookLocal.cjs'));
 const {WORKBOOK1_FORMS}=require(path.join(desktop,'electron/originalProcessExcelTemplate.cjs'));
 const admin=await h.createUser(db,{username:'task13-admin',role:'admin'});
 const token=(await h.loginManagement(admin.username,admin.password)).token;
 const [processes]=await db.query('SELECT id,process_code FROM processes WHERE process_code IN (?)',[codes]);
 assert.equal(processes.length,6);
 for(const p of processes){
  const code=p.process_code,form=WORKBOOK1_FORMS[code];
  const actor=await h.createUser(db,{username:'task13-'+code.toLowerCase(),role:'worker',workerCode:'T13'+code,processCodes:[code]});
  const ids=[];
  for(const [date,output] of [[day,100],[day,0],[next,50]]){
   const [row]=await db.query('INSERT INTO production_reports (worker_id,process_id,work_date,shift,product_name,operation_mode,tt_ok,tt_ng,actual_output,actual_time,total_time,deduction_time,standard_output,training_percent_snapshot,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[actor.workerId,p.id,date,'A','T13-'+code,'MANUAL',output,0,output,2,2,0,100,100,'approved']);
   ids.push(row.insertId);
  }
  const snapshot=async()=> (await db.query('SELECT * FROM production_reports WHERE id IN (?) ORDER BY id',[ids]))[0];
  const before=await snapshot();
  const d=await h.request('GET','/api/dashboard/summary?from='+day+'&to='+next+'&process_id='+p.id,{token});
  assert.equal(d.status,200,JSON.stringify(d.body));
  assert.deepEqual([d.body.data.approved_count,d.body.data.total_ok,d.body.data.total_ng],[3,150,0],code);
  const read=async()=>{
   const e=await h.request('GET','/api/reports/export-excel/company-data?date='+day+'&process_codes='+code+'&fresh=1',{token});
   assert.equal(e.status,200,JSON.stringify(e.body));
   const payload=e.body.data, rows=payload.processes[code].reports;
   assert.deepEqual(rows.map(x=>Number(x.id)).sort((a,b)=>a-b),ids.slice().sort((a,b)=>a-b),code+' API identities');
   assert.equal(rows.reduce((sum,x)=>sum+Number(x.actual_output),0),150,code+' API output');
   const built=await buildProcessWorkbookLocal({date:day,processCode:code,payload});
   const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);
   const sheet=wb.getWorksheet(form.sheet),sync=wb.getWorksheet('_KTC_SYNC');
   assert.ok(sheet);assert.equal(sync.state,'veryHidden');
   const meta=JSON.parse(String(sync.getCell('A1').value));assert.equal(meta.processCode,code);
   const outputCol=Object.keys(form.fields).find(k=>form.fields[k]==='output');
   const actual=[];
   sheet.eachRow(row=>{
    if(row.getCell('C').value!=='T13'+code)return;
    const cell=row.getCell(outputCol);actual.push([row.getCell('A').value,cell.type===ExcelJS.ValueType.Formula?cell.result:cell.value]);
   });
   assert.deepEqual(actual,[[1,100],[2,0],[1,50]],code+' STT and cached output');
   for(const sh of wb.worksheets)sh.eachRow(row=>row.eachCell(cell=>{
    assert.notEqual(cell.type,ExcelJS.ValueType.Error,code+' '+sh.name+'!'+cell.address);
    if(cell.type===ExcelJS.ValueType.Formula){
      assert.doesNotMatch(cell.formula,/#REF!|#NAME\\?|_xlfn\\./i,code+' '+sh.name+'!'+cell.address);
      assert.ok(!(cell.result&&typeof cell.result==='object'&&cell.result.error),code+' cached formula error');
    }
   }));
   return actual;
  };
  const first=await read(),second=await read();
  assert.deepEqual(second,first,code+' repeat export preserves rows');
  assert.deepEqual(await snapshot(),before,code+' export is read-only');
 }
 console.log('TASK13_SIX_WORKBOOK_API_DASHBOARD_XLSX_PASS');
});
