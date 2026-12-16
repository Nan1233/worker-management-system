'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const mysql = require('mysql2/promise');
const h = require('./harness');

const opts = { skip: h.skipReason };
const eventsUrl = '/api/machine-production-events';
const state = {};
const products = ['SYNTH-X', 'SYNTH-Y', 'SYNTH-X'];
const workDate = h.vnDate(-1);
const historicalDate = h.vnDate(-2);

async function initializeSyntheticDatabase(connection) {
  const env = process.env;
  assert.equal(env.KTC_IT_DB_HOST, '127.0.0.1');
  assert.match(env.KTC_IT_DB_NAME, /^ktc_it_gc02(?:_[A-Za-z0-9]+)?$/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ktc-gc02-'));
  const schema = path.join(dir, 'schema.sql');
  // The harness owns and verifies the very connection used for all fixture SQL.
  try {
    const { verifyIdentity } = require('./disposableGuard.cjs');
    const tables = await verifyIdentity(connection, env.KTC_IT_DB_NAME);
    assert.equal(tables.length, 0);
    await connection.query(fs.readFileSync(path.join(__dirname,'task18-rc-schema.sql'),'utf8'));
    // Restore archived migration 027 runtime columns omitted by the RC canonical DDL.
    const archive=fs.readFileSync(path.join(__dirname,'browser-schema-archive.sql'),'utf8');
    await connection.query(archive.slice(0,archive.indexOf('-- Report edit proposals:')));

    // Historical witnesses exist BEFORE 065/066; use distinct IDs/date from lifecycle fixtures.
    const day='2020-01-02';
    await connection.query("INSERT INTO users(id,username,password,full_name) VALUES(90001,'historical-rc-a','disabled','Synthetic historical A'),(90002,'historical-rc-b','disabled','Synthetic historical B')");
    await connection.query("INSERT INTO workers(id,user_id,worker_code,training_percent) VALUES(90001,90001,'99001',100),(90002,90002,'99002',50)");
    await connection.query("INSERT INTO machine_production_events(id,process_id,machine_id,machine_code,product_code,work_date,shift,physical_ok_quantity,physical_counted_output,physical_total_output,machine_time_hours,maximum_output,standard_output,exclude_kqd_from_tt_snapshot,status,created_by) VALUES(90001,1,5,'5','SYNTH-X',?,'A',600,600,600,8,800,100,1,'approved',90001)",[day]);
    for(const [id,hours,deduction,training] of [[90001,5,1,100],[90002,4,0,50]]){
      await connection.query("INSERT INTO production_reports(id,worker_id,process_id,work_date,shift,operation_mode,machine_no,product_name,total_time,actual_time,deduction_time,standard_output,training_percent_snapshot,actual_output,tt_ok,status) VALUES(?,?,1,?,'A','MACHINE','5','SYNTH-X',?,?,?,100,?,600,600,'approved')",[id,id,day,hours,hours-deduction,deduction,training]);
      await connection.query("INSERT INTO production_report_machine_lines(id,report_id,machine_event_id,machine_id,machine_code,product_code,machine_time_hours,deduction_time_hours,standard_output,ok_quantity,maximum_output,counted_output,earned_standard_hours) VALUES(?,?,90001,5,'5','SYNTH-X',?,?,100,600,800,600,6)",[id,id,hours,deduction]);
      await connection.query("INSERT INTO production_report_snapshots(report_id,snapshot_type,snapshot_data) VALUES(?,'historical',?)",[id,JSON.stringify({training,deduction,hours})]);
    }
    const snapshot=async()=> {
      const out=[];
      for(const [table,filter] of [['production_reports','id>=90001'],['production_report_machine_lines','id>=90001'],['production_report_snapshots','report_id>=90001']]){
        const [rows]=await connection.query('SELECT * FROM '+table+' WHERE '+filter+' ORDER BY id');out.push(rows);
      }
      const [events]=await connection.query('SELECT id,machine_time_hours,physical_counted_output,exclude_kqd_from_tt_snapshot,updated_at FROM machine_production_events WHERE id=90001');out.push(events);return out;
    };
    const before=await snapshot();
    const manifest=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../migrations/manifest.json'),'utf8'));
    assert.equal(manifest.latestVersion,44);assert.equal(manifest.latestMigration,'066_gc_worker_group_version.sql');
    await h.applyMigration(connection,'064_gc_kqd_first_enabled.sql',fs.readFileSync(path.resolve(__dirname,'../../migrations/064_gc_kqd_first_enabled.sql'),'utf8'));
    for(const file of ['065_gc_independent_accounting.sql','066_gc_worker_group_version.sql']){
      const migration=fs.readFileSync(path.resolve(__dirname,'../../migrations',file),'utf8');
      await h.applyMigration(connection,file,migration);
      console.log('GC_MIGRATION_APPLIED',file,createHash('sha256').update(migration).digest('hex'));
    }
    assert.deepEqual(await snapshot(),before);
    const [[legacy]]=await connection.query('SELECT physical_deduction_hours FROM machine_production_events WHERE id=90001');assert.equal(legacy.physical_deduction_hours,null);
    console.log('TASK18_HISTORICAL_RC_DDL_PRESERVATION_PASS');
    // Restore candidate-only structural additions needed by the existing harness.
    await connection.query("ALTER TABLE machines ADD COLUMN gc_work_type VARCHAR(10) NULL");
    await connection.query("ALTER TABLE production_temp_machine_lines DROP COLUMN participation_start_at, DROP COLUMN participation_end_at");
    await connection.query("ALTER TABLE production_report_machine_lines DROP COLUMN participation_start_at, DROP COLUMN participation_end_at");
    // Keep canonical NOT NULL / no-default snapshot contract. Real writes must bind the field.
    await connection.query("INSERT INTO processes (id,process_code,process_name) VALUES (1,'GC','Synthetic GC'),(2,'MAI','Synthetic MAI')");
    await connection.query("INSERT INTO machines (id,process_id,machine_code,machine_name,gc_work_type,is_automatic,max_workers_per_machine,output_basis) VALUES (5,1,'5','Synthetic 5','LONG',1,4,'MACHINE'),(6,1,'ML6','Synthetic normal ML6','LONG',0,1,'PRODUCT')");
    await connection.query(fs.readFileSync(path.resolve(__dirname, '../../migrations/061_gc_product_calculation_policy.sql'), 'utf8'));
    await connection.query(fs.readFileSync(path.resolve(__dirname, '../../migrations/062_gc_machine_participation_intervals.sql'), 'utf8'));
    const [[sharedMachine]] = await connection.query('SELECT max_workers_per_machine FROM machines WHERE id=5');
    assert.equal(Number(sharedMachine.max_workers_per_machine), 2, 'migration caps explicitly configured GC shared machines at two workers');
    await connection.query("INSERT INTO product_standards (process_id,work_type,product_code,standard_output) VALUES (1,'Lồng','SYNTH-X',100),(1,'Lồng','SYNTH-Y',100)");
    // Real historical versions, effective before every fixture work date.
    await connection.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,effective_to,status) VALUES (1,'SYNTH-X',100,0,1,?,NULL,'active'),(1,'SYNTH-Y',100,0,1,?,NULL,'active')",[h.vnDate(-30),h.vnDate(-30)]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test.before(async () => {
  if (!h.enabled) return;
  ({ db: state.db } = await h.start({ initializeDatabase: initializeSyntheticDatabase }));
  // Model imports are permitted only after the existing harness validates runtime and boots.
  const connection=await state.db.getConnection();
  try {
    const day='2020-01-02';
    const model=require('../../models/gcAccountingModel');
    await connection.beginTransaction();
    try{
      for(const [workerId,workerDeductionHours] of [[90001,1],[90002,0]])await model.createWorkerGroup(connection,{workerId,requestId:'rc-upgrade',processId:1,workDate:day,shift:'A',workerTotalHours:8,workerDeductionHours});
      const updated=await model.updateWorkerGroupHours(connection,{workerId:90001,requestId:'rc-upgrade',processId:1,workDate:day,shift:'A',workerTotalHours:8,workerDeductionHours:0,expectedVersion:1});
      assert.equal(updated.group_version,2);
      await assert.rejects(model.updateWorkerGroupHours(connection,{workerId:90001,requestId:'rc-upgrade',processId:1,workDate:day,shift:'A',workerTotalHours:8,workerDeductionHours:1,expectedVersion:1}),{code:'GC_GROUP_VERSION_CONFLICT'});
      await model.updatePhysicalDeduction(connection,90001,0);
      await connection.commit();
    }catch(e){await connection.rollback();throw e;}
    const [[zero]]=await connection.query('SELECT physical_deduction_hours FROM machine_production_events WHERE id=90001');assert.equal(Number(zero.physical_deduction_hours),0);assert.notEqual(zero.physical_deduction_hours,null);
    const [groups]=await connection.query('SELECT worker_id,worker_deduction_hours,group_version FROM gc_worker_report_groups ORDER BY worker_id');assert.deepEqual(groups.map(g=>[Number(g.worker_id),Number(g.worker_deduction_hours),Number(g.group_version)]),[[90001,0,2],[90002,0,1]]);
    console.log('TASK18_HISTORICAL_RC_UPGRADE_PASS');
    // Remove only the isolated witnesses after asserting migration preservation;
    // existing HTTP scenarios retain their own deterministic fixtures.
    await connection.query('DELETE FROM gc_worker_report_groups WHERE worker_id IN (90001,90002)');
    await connection.query('DELETE FROM production_report_snapshots WHERE report_id IN (90001,90002)');
    await connection.query('DELETE FROM production_report_machine_lines WHERE id IN (90001,90002)');
    await connection.query('DELETE FROM production_reports WHERE id IN (90001,90002)');
    await connection.query('DELETE FROM machine_production_events WHERE id=90001');
    await connection.query('DELETE FROM workers WHERE id IN (90001,90002)');
    await connection.query('DELETE FROM users WHERE id IN (90001,90002)');
  } finally { connection.release(); }

  await h.request('GET', '/api/health/ready');
  state.worker = await h.createUser(state.db, { username: 'gc-synthetic-1', role: 'worker', workerCode: '9101', processCodes: ['GC'] });
  state.historicalWorker = await h.createUser(state.db, { username: 'gc-synthetic-2', role: 'worker', workerCode: '9102', processCodes: ['GC'] });
  state.thirdWorker = await h.createUser(state.db, { username: 'gc-synthetic-3', role: 'worker', workerCode: '9103', processCodes: ['GC'] });
  state.secondWorkerToken = (await h.loginWorker('9102')).token;
  state.thirdWorkerToken = (await h.loginWorker('9103')).token;
  state.fourthWorker = await h.createUser(state.db, { username: 'gc-synthetic-4', role: 'worker', workerCode: '9104', processCodes: ['GC'] });
  state.fourthWorkerToken = (await h.loginWorker('9104')).token;
  assert.ok(state.fourthWorkerToken);
  state.workerToken = (await h.loginWorker('9101')).token;
  for (const [username, role, processCodes] of [
    ['gc-manager', 'manager', ['GC']], ['gc-other', 'manager', ['MAI']], ['gc-admin', 'admin', []]
  ]) {
    const account = await h.createUser(state.db, { username, role, processCodes });
    const login = await h.loginManagement(username, account.password);
    assert.equal(login.status, 200, JSON.stringify(login.body));
    state[username] = login.token;
  }
  assert.ok(state.workerToken && state.secondWorkerToken);
});
test.after(async () => { if (h.enabled) await h.stop(); });


test('GAP01 competing distinct Excel edits',opts,async()=>{
 const date=h.vnDate(-10);
 const [[standard]]=await state.db.query("SELECT id FROM product_standard_versions WHERE process_id=1 AND product_code='SYNTH-X' AND version_no=1");
 const [insert]=await state.db.query("INSERT INTO production_reports(worker_id,process_id,work_date,shift,operation_mode,product_name,total_time,actual_time,deduction_time,standard_output,standard_version_id,training_percent_snapshot,actual_output,tt_ok,tt_ng,kqd_tuot,status,note,updated_at) VALUES (?,1,?,'A','MANUAL','SYNTH-X',5,4,1,100,?,50,200,185,15,5,'approved','original', '2020-01-02 00:00:00')",[state.worker.workerId,date,standard.id]);
 const id=insert.insertId,token=state['gc-admin'];
 const [defectType]=await state.db.query("INSERT INTO defect_types(process_id,defect_code,defect_name) VALUES (1,'GAP01-NG','Synthetic defect')");
 const [deductionType]=await state.db.query("INSERT INTO deduction_types(process_id,deduction_code,deduction_name) VALUES (1,'GAP01-D','Synthetic deduction')");
 await state.db.query('INSERT INTO production_report_defects(report_id,defect_type_id,quantity) VALUES (?,?,15)',[id,defectType.insertId]);
 await state.db.query('INSERT INTO production_report_deductions(report_id,deduction_type_id,hours) VALUES (?,?,1)',[id,deductionType.insertId]);
 await state.db.query("INSERT INTO production_report_snapshots(report_id,snapshot_type,snapshot_data) VALUES (?,'historical',?)",[id,JSON.stringify({training:50,deduction:1})]);
 const read=async()=>{
  const [[report]]=await state.db.query('SELECT * FROM production_reports WHERE id=?',[id]);
  const [snapshots]=await state.db.query('SELECT * FROM production_report_snapshots WHERE report_id=? ORDER BY id',[id]);
  const [versions]=await state.db.query("SELECT * FROM report_versions WHERE report_type='approved' AND report_id=? ORDER BY version_no",[id]);
  const [audit]=await state.db.query("SELECT * FROM activity_logs WHERE action='REPORT_UPDATED_FROM_EXCEL' AND entity_id=? ORDER BY id",[String(id)]);
  const [defects]=await state.db.query('SELECT defect_type_id,quantity FROM production_report_defects WHERE report_id=? ORDER BY defect_type_id',[id]);
  const [deductions]=await state.db.query('SELECT deduction_type_id,hours FROM production_report_deductions WHERE report_id=? ORDER BY deduction_type_id',[id]);
  return {report,snapshots,versions,audit,defects,deductions};
 };
 const before=await read();
 assert.equal(Number(before.report.tt_ng),15);
 assert.equal(Number(before.report.deduction_time),1);
 assert.deepEqual(before.defects.map(x=>[Number(x.defect_type_id),Number(x.quantity)]),[[Number(defectType.insertId),15]]);
 assert.deepEqual(before.deductions.map(x=>[Number(x.deduction_type_id),Number(x.hours)]),[[Number(deductionType.insertId),1]]);
 console.log('GAP01_FIXTURE_DETAILS_VALID NG=15 deduction=1');
 const detail=await h.request('GET','/api/production/'+id,{token});assert.equal(detail.status,200);
 const version=detail.body.data.updated_at;assert.ok(version);
 const notes=['gap01 competing A','gap01 competing B'];
 const submit=note=>h.request('POST','/api/production/excel-sync',{token,body:{changes:[{id,expected_updated_at:version,patch:{note},source:{file:'synthetic.xlsx'}}]}});
 const responses=await Promise.all(notes.map(submit));
 assert.deepEqual(responses.map(x=>x.status).sort(),[200,207],JSON.stringify(responses));
 const winner=responses.findIndex(x=>x.status===200),loser=1-winner;
 assert.equal(responses[winner].body.succeeded,1);
 assert.equal(responses[loser].body.results[0].status,409);
 assert.equal(responses[loser].body.results[0].code,'REPORT_VERSION_CONFLICT');
 const after=await read();
 assert.equal(after.report.note,notes[winner]);assert.notEqual(after.report.note,notes[loser]);
 assert.notDeepEqual(after.report.updated_at,before.report.updated_at);
 assert.equal(after.audit.length,before.audit.length+1);
 assert.ok(after.versions.length>before.versions.length);
 assert.deepEqual(after.snapshots,before.snapshots);
 assert.deepEqual(after.defects,before.defects);
 assert.deepEqual(after.deductions,before.deductions);
 for(const k of ['standard_version_id','training_percent_snapshot','total_time','actual_time','deduction_time','actual_output','tt_ok','tt_ng','kqd_tuot'])assert.deepEqual(after.report[k],before.report[k],k);
 const replay=await submit(notes[loser]);assert.equal(replay.status,207);assert.equal(replay.body.results[0].status,409);assert.equal(replay.body.results[0].code,'REPORT_VERSION_CONFLICT');
 assert.deepEqual(await read(),after);
 console.log('GAP01_DISTINCT_EXCEL_RACE_PASS winner='+winner+' HTTP=200/207 item=409 audit_delta=1 snapshot=preserved NG=15 deduction=1 details=preserved replay=unchanged');
});
