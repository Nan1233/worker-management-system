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
      await h.applyMigration(connection, file, fs.readFileSync(path.join(migrationDir, file), 'utf8'));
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


async function ensureExplicitK2Fixture(db, processId) {
 const names=['Tái đi CVN','KQD','THIẾU LIỆU','CHỜ XLBV'];
 const [rows]=await db.query("SELECT defect_name FROM defect_types WHERE process_id=? AND status='active'",[processId]);
 const norm=s=>String(s).normalize('NFC').trim().toUpperCase();
 for(const [i,name] of names.entries()) if(!rows.some(row=>norm(row.defect_name)===norm(name))) await db.query("INSERT INTO defect_types (process_id,defect_code,defect_name,status) VALUES (?,?,?,'active')",[processId,'IT-K2-EXPLICIT-'+i,name]);
 await db.query("INSERT INTO machines (process_id,machine_code,machine_name,status) VALUES (?,?,?,'active') ON DUPLICATE KEY UPDATE status='active'",[processId,'IT-K2-EXPLICIT-M','Synthetic K2 machine']);
}

test('K2 explicit manual HTTP lifecycle retains F, independent E and all NG through version and restore',options,async()=>{
 const db=state.db, worker=state.workerTokenK2, manager=state.managerTokenK2;
 const [[proc]]=await db.query("SELECT id FROM processes WHERE process_code='K2'");
 await ensureExplicitK2Fixture(db,proc.id);
 const product='IT-K2-EXPLICIT',date=h.vnDate(-4);
 await db.query("INSERT INTO product_standards (process_id,work_type,product_code,standard_output,status) VALUES (?,?,?,?, 'active')",[proc.id,'K2',product,100]);
 await db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,status) VALUES (?,?,100,0,1,?,'active')",[proc.id,product,h.vnDate(-30)]);
 const [catalogue]=await db.query("SELECT id,defect_name FROM defect_types WHERE process_id=? AND status='active'",[proc.id]);
 const normalize=s=>String(s).normalize('NFC').trim().toUpperCase();
 const defects=[['TÁI ĐI CVN',8],['KQD',4],['THIẾU LIỆU',5],['CHỜ XLBV',10]].map(([name,quantity])=>{
   const master=catalogue.find(d=>normalize(d.defect_name)===name);
   assert.ok(master,'required catalogue '+name);
   return {defect_type_id:master.id,quantity};
 });
 const body=await h.manualReportBody(db,{processCode:'K2',workDate:date,shift:'A',ok:185,ng:15,actualHours:4,deductionHours:2,productCode:product,standardOutput:100});
 Object.assign(body,{total_time:5,extra_data:{k2_shortage_hours:1},defects});
 const created=await h.submitReport(worker,body);assert.equal(created.status,201,JSON.stringify(created.body));
 const id=created.body.id;
 const check=async(approved,reportId,f,ok)=>{
   const table=approved?'production_reports':'production_reports_temp';
   const child=approved?'production_report':'production_temp';
   const fk=approved?'report_id':'temp_report_id';
   const [[row]]=await db.query('SELECT * FROM '+table+' WHERE id=?',[reportId]);assert.ok(row);
   const extra=typeof row.extra_data==='string'?JSON.parse(row.extra_data):row.extra_data;
   assert.equal(extra.k2_shortage_hours,f);
   assert.deepEqual(['total_time','actual_time','deduction_time','tt_ok','tt_ng','actual_output'].map(k=>Number(row[k])),[4+f,4,2,ok,15,ok+15]);
   const [details]=await db.query('SELECT defect_type_id,quantity FROM '+child+'_defects WHERE '+fk+'=?',[reportId]);
   assert.deepEqual(details.map(d=>[Number(d.defect_type_id),Number(d.quantity)]).sort((a,b)=>a[0]-b[0]),defects.map(d=>[Number(d.defect_type_id),d.quantity]).sort((a,b)=>a[0]-b[0]));
   const [deductions]=await db.query('SELECT hours FROM '+child+'_deductions WHERE '+fk+'=?',[reportId]);
   assert.equal(deductions.reduce((sum,d)=>sum+Number(d.hours),0),2);
   return row;
 };
 let pending=await check(false,id,1,185);
 const pendingEdit=await h.request('PUT','/api/production-temp/'+id,{token:worker,body:{...body,total_time:4,extra_data:{k2_shortage_hours:0},expected_updated_at:pending.updated_at}});
 assert.equal(pendingEdit.status,200,JSON.stringify(pendingEdit.body));
 pending=await check(false,id,0,185);
 const omitted=await h.request('PUT','/api/production-temp/'+id,{token:worker,body:{note:'Preserve zero F when omitted',expected_updated_at:pending.updated_at}});
 assert.equal(omitted.status,200,JSON.stringify(omitted.body));
 pending=await check(false,id,0,185);
 const pendingAgain=await h.request('PUT','/api/production-temp/'+id,{token:worker,body:{...body,expected_updated_at:pending.updated_at}});
 assert.equal(pendingAgain.status,200,JSON.stringify(pendingAgain.body));await check(false,id,1,185);
 const approval=await h.request('POST','/api/production-temp/approve-selected',{token:manager,body:{ids:[id]}});
 assert.equal(approval.status,200,JSON.stringify(approval.body));
 const approvedId=approval.body.data.approved_ids[0];
 let row=await check(true,approvedId,1,185);
 const edit=await h.request('PUT','/api/production/'+approvedId,{token:manager,body:{tt_ok:186,note:'K2 explicit edit',reason:'Synthetic regression',expected_updated_at:row.updated_at}});
 assert.equal(edit.status,200,JSON.stringify(edit.body));row=await check(true,approvedId,1,186);
 const [[target]]=await db.query("SELECT version_no,snapshot_json FROM report_versions WHERE report_type='approved' AND report_id=? AND version_no=?",[approvedId,Number(edit.body.version)]);
 assert.ok(target);
 const snapshot=typeof target.snapshot_json==='string'?JSON.parse(target.snapshot_json):target.snapshot_json;
 const extra=typeof snapshot.report.extra_data==='string'?JSON.parse(snapshot.report.extra_data):snapshot.report.extra_data;
 assert.equal(extra.k2_shortage_hours,1);
 assert.equal(snapshot.defects.reduce((sum,d)=>sum+Number(d.quantity),0),27);
 const second=await h.request('PUT','/api/production/'+approvedId,{token:manager,body:{tt_ok:187,note:'K2 second edit',reason:'Synthetic regression',expected_updated_at:row.updated_at}});
 assert.equal(second.status,200,JSON.stringify(second.body));row=await check(true,approvedId,1,187);
 const restored=await h.request('POST','/api/production/'+approvedId+'/versions/'+target.version_no+'/restore',{token:manager,body:{expected_updated_at:row.updated_at,reason:'Synthetic K2 restore'}});
 assert.equal(restored.status,200,JSON.stringify(restored.body));await check(true,approvedId,1,186);
});

test('K2 explicit machine HTTP lifecycle preserves F and full NG details',options,async()=>{
 const db=state.db,worker=state.workerTokenK2,manager=state.managerTokenK2;
 const [[proc]]=await db.query("SELECT id FROM processes WHERE process_code='K2'");
 await ensureExplicitK2Fixture(db,proc.id);
 const [[machine]]=await db.query("SELECT id,machine_code FROM machines WHERE process_id=? AND machine_code='IT-K2-EXPLICIT-M' AND status='active'",[proc.id]);assert.ok(machine);
 const product='IT-K2-MACHINE-EXPLICIT',date=h.vnDate(-5);
 await db.query("INSERT INTO product_standards (process_id,work_type,product_code,standard_output,status) VALUES (?,?,?,?, 'active')",[proc.id,'K2',product,100]);
 await db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,status) VALUES (?,?,100,0,1,?,'active')",[proc.id,product,h.vnDate(-30)]);
 const [catalogue]=await db.query("SELECT id,defect_name FROM defect_types WHERE process_id=? AND status='active'",[proc.id]);
 const defects=[['TÁI ĐI CVN',8],['KQD',4],['THIẾU LIỆU',5],['CHỜ XLBV',10]].map(([name,quantity])=>{const d=catalogue.find(x=>String(x.defect_name).normalize('NFC').trim().toUpperCase()===name);assert.ok(d,name);return {defect_type_id:d.id,quantity};});
 const body=await h.manualReportBody(db,{processCode:'K2',workDate:date,shift:'A',ok:0,ng:0,actualHours:4,deductionHours:2,productCode:product,standardOutput:100});
 const line={machine_code:machine.machine_code,product_code:product,machine_time_hours:5,actual_time_hours:4,deduction_time_hours:2,ok_quantity:185,ng_quantity:15,defects,deductions:body.deductions};
 Object.assign(body,{operation_mode:'MACHINE',machine_no:machine.machine_code,total_time:5,extra_data:{k2_shortage_hours:1},deductions:[],machine_lines:[line]});
 const created=await h.submitReport(worker,body);assert.equal(created.status,201,JSON.stringify(created.body));const id=created.body.id;
 const check=async(approved,id,ok)=>{const table=approved?'production_reports':'production_reports_temp',child=approved?'production_report':'production_temp',fk=approved?'report_id':'temp_report_id';const [[r]]=await db.query('SELECT * FROM '+table+' WHERE id=?',[id]);assert.ok(r);const extra=typeof r.extra_data==='string'?JSON.parse(r.extra_data):r.extra_data;assert.equal(extra.k2_shortage_hours,1);assert.deepEqual(['total_time','actual_time','deduction_time','tt_ok','tt_ng','actual_output'].map(k=>Number(r[k])),[5,4,2,ok,15,ok+15]);const [lines]=await db.query('SELECT * FROM '+child+'_machine_lines WHERE '+fk+'=?',[id]);assert.equal(lines.length,1);const l=lines[0];assert.deepEqual([Number(l.machine_time_hours),Number(l.deduction_time_hours),Number(l.ok_quantity),Number(l.ng_quantity)],[5,2,ok,15]);const [details]=await db.query('SELECT defect_type_id,quantity FROM '+child+'_machine_defects WHERE machine_line_id=?',[l.id]);assert.deepEqual(details.map(d=>[Number(d.defect_type_id),Number(d.quantity)]).sort((a,b)=>a[0]-b[0]),defects.map(d=>[Number(d.defect_type_id),d.quantity]).sort((a,b)=>a[0]-b[0]));return {r,l};};
 let pending=await check(false,id,185);
 const pe=await h.request('PUT','/api/production-temp/'+id,{token:worker,body:{...body,tt_ok:185,tt_ng:15,actual_output:200,note:'Synthetic K2 machine pending',expected_updated_at:pending.r.updated_at}});assert.equal(pe.status,200,JSON.stringify(pe.body));await check(false,id,185);
 const approval=await h.request('POST','/api/production-temp/approve-selected',{token:manager,body:{ids:[id]}});assert.equal(approval.status,200,JSON.stringify(approval.body));const aid=approval.body.data.approved_ids[0];
 let approved=await check(true,aid,185);
 const detail=await h.request('GET','/api/production/'+aid,{token:worker});assert.equal(detail.status,200,JSON.stringify(detail.body));
 const keys=['total_time','actual_time','deduction_time','standard_output','tt_ok','tt_ng','actual_output'];
 assert.deepEqual(keys.map(k=>Number(detail.body.data[k])),[5,4,2,100,185,15,200]);
 const list=await h.request('GET','/api/production?date_from='+date+'&date_to='+date+'&process_id='+proc.id,{token:manager});assert.equal(list.status,200,JSON.stringify(list.body));const visible=list.body.data.find(r=>Number(r.id)===Number(aid));assert.ok(visible);assert.deepEqual(keys.map(k=>Number(visible[k])),[5,4,2,100,185,15,200]);
 const monthly=await h.request('GET','/api/production?date_from='+date+'&date_to='+date+'&process_id='+proc.id+'&monthly_worker_summary=1',{token:manager});assert.equal(monthly.status,200,JSON.stringify(monthly.body));const m=monthly.body.inspection_monthly_summary.find(r=>Number(r.worker_id)===Number(approved.r.worker_id));assert.ok(m);assert.equal(m.actual_output,200);
 const dashboard=await h.request('GET','/api/dashboard/summary?from='+date+'&to='+date+'&process_id='+proc.id,{token:manager});assert.equal(dashboard.status,200,JSON.stringify(dashboard.body));const w=dashboard.body.data.worker_summary.find(r=>Number(r.worker_id)===Number(approved.r.worker_id));assert.ok(w);assert.equal(w.actual_output,200);assert.equal(w.worker_hours,4);
 const edit=async(ok,current)=>h.request('PUT','/api/production/'+aid,{token:manager,body:{machine_lines:[{id:current.l.id,ok_quantity:ok,ng_quantity:15,actual_quantity:ok+15,defects}],reason:'Synthetic K2 machine quantity edit',expected_updated_at:current.r.updated_at}});
 const first=await edit(186,approved);assert.equal(first.status,200,JSON.stringify(first.body));approved=await check(true,aid,186);
 const [[target]]=await db.query("SELECT version_no,snapshot_json FROM report_versions WHERE report_type='approved' AND report_id=? AND version_no=?",[aid,Number(first.body.version)]);assert.ok(target);const snap=typeof target.snapshot_json==='string'?JSON.parse(target.snapshot_json):target.snapshot_json;assert.equal(snap.machineLines[0].defects.reduce((s,d)=>s+Number(d.quantity),0),27);
 const second=await edit(187,approved);assert.equal(second.status,200,JSON.stringify(second.body));approved=await check(true,aid,187);
 const restored=await h.request('POST','/api/production/'+aid+'/versions/'+target.version_no+'/restore',{token:manager,body:{reason:'Synthetic K2 machine restore',expected_updated_at:approved.r.updated_at}});assert.equal(restored.status,200,JSON.stringify(restored.body));await check(true,aid,186);
});
