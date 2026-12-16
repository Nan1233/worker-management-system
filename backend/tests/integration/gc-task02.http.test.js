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

const reportBody = (requestId, lines = products) => ({
  process_id: 1, work_date: workDate, shift: 'A', operation_mode: 'MACHINE',
  machine_no: '5', product_name: lines[0], total_time: 2 * lines.length, actual_time: 2 * lines.length,
  deduction_time: 0, tt_ok: 150 * lines.length, tt_ng: 0, actual_output: 150 * lines.length,
  standard_output: 100, client_request_id: requestId, defects: [], deductions: [],
  machine_lines: lines.map((product_code, index) => ({
    machine_id: 5, machine_code: '5', product_code, machine_time_hours: 2,
    standard_output: 100, ok_quantity: 150, ng_quantity: 0, defects: [], deductions: []
  }))
});
const approveReports = (ids, token = state['gc-manager']) =>
  h.request('POST', '/api/production-temp/approve-selected', { token, body: { ids } });
const postEvent = (body, token = state['gc-manager']) =>
  h.request('POST', eventsUrl, { token, body });
const eventBody = (line) => ({
  process_id: 1, machine_id: 5, machine_code: '5', product_code: line.product_code,
  work_date: workDate, shift: 'A', physical_ok_quantity: 150, machine_time_hours: 2,
  defects: [], temp_machine_line_ids: [line.id]
});
const excel = (date) => h.request('GET', `/api/reports/export-excel/company-data?date=${date}&process_codes=GC&fresh=1`,
  { token: state['gc-admin'] });

test('GC HTTP submit, retry, physical run creation, approval, editing and Excel payload', opts, async () => {
  const body = reportBody('gc02-concurrent-submit');
  const submissions = await Promise.all([h.submitReport(state.workerToken, body), h.submitReport(state.workerToken, body)]);
  assert.deepEqual(submissions.map(result => result.status).sort(), [200, 201], JSON.stringify(submissions));
  const retry = await h.submitReport(state.workerToken, body);
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.equal(retry.body.duplicate_reason, 'request_id');
  assert.equal(retry.body.id, submissions.find(result => result.status === 201).body.id);

  const [lines] = await state.db.query(`SELECT ml.id, ml.product_code, ml.temp_report_id
    FROM production_temp_machine_lines ml JOIN production_reports_temp r ON r.id=ml.temp_report_id
    WHERE r.worker_id=? ORDER BY ml.id`, [state.worker.workerId]);
  assert.deepEqual(lines.map(line => line.product_code), products);
  const ids = lines.map(line => line.temp_report_id);
  const sharedWorker = await h.submitReport(state.secondWorkerToken, reportBody('gc02-second-worker', ['SYNTH-X']));
  assert.equal(sharedWorker.status, 201, JSON.stringify(sharedWorker.body));
  const durationBody = (requestId, hours, machineId=6, machineCode='ML6') => {
    const body = reportBody(requestId, ['SYNTH-X']);
    return {...body,machine_no:machineCode,total_time:hours,actual_time:hours,
      machine_lines:[{...body.machine_lines[0],machine_id:machineId,machine_code:machineCode,machine_time_hours:hours}]};
  };
  const normalHandoffA = await h.submitReport(state.workerToken, durationBody('gc02-normal-handoff-a',6));
  assert.equal(normalHandoffA.status,201,JSON.stringify(normalHandoffA.body));
  const normalHandoffB = await h.submitReport(state.secondWorkerToken, durationBody('gc02-normal-handoff-b',6));
  assert.equal(normalHandoffB.status,201,JSON.stringify(normalHandoffB.body));
  const normalOverflow = await h.submitReport(state.thirdWorkerToken,durationBody('gc02-normal-overflow',1));
  assert.equal(normalOverflow.status,422,JSON.stringify(normalOverflow.body));
  assert.equal(normalOverflow.body.code,'MACHINE_WORKER_LIMIT_EXCEEDED');
  const thirdWorker = await h.submitReport(state.thirdWorkerToken,durationBody('gc02-third-worker',12,5,'5'));
  assert.equal(thirdWorker.status,201,JSON.stringify(thirdWorker.body));
  const fourthWorker = await h.submitReport(state.fourthWorkerToken,durationBody('gc02-shared-overflow',5,5,'5'));
  assert.equal(fourthWorker.status,422,JSON.stringify(fourthWorker.body));
  assert.equal(fourthWorker.body.code,'MACHINE_WORKER_LIMIT_EXCEEDED');
  const [handoffRows]=await state.db.query('SELECT machine_time_hours,participation_start_at,participation_end_at FROM production_temp_machine_lines WHERE temp_report_id IN (?,?)',[normalHandoffA.body.id,normalHandoffB.body.id]);
  assert.equal(handoffRows.length,2);
  for(const row of handoffRows){
    assert.equal(Number(row.machine_time_hours),6);
    assert.equal(row.participation_start_at,null);
    assert.equal(row.participation_end_at,null);
  }
  const env = process.env;
  const independent = await mysql.createConnection({
    host: env.KTC_IT_DB_HOST, port: Number(env.KTC_IT_DB_PORT || 3306),
    user: env.KTC_IT_DB_USER, password: env.KTC_IT_DB_PASSWORD || '', database: env.KTC_IT_DB_NAME
  });
  try {
    const lockKey = createHash('sha256').update(`machine-capacity:1:${workDate}:A:5`).digest('hex');
    const [releasedLock] = await independent.query(
      'SELECT logical_key FROM production_report_duplicate_locks WHERE logical_key=? FOR UPDATE NOWAIT', [lockKey]
    );
    assert.equal(releasedLock.length, 1);
  } finally {
    await independent.end();
  }

  const outsideEvent = await postEvent(eventBody(lines[0]), state['gc-other']);
  assert.equal(outsideEvent.status, 403, JSON.stringify(outsideEvent.body));
  const outsideApproval = await approveReports([ids[0]], state['gc-other']);
  assert.ok([403, 409].includes(outsideApproval.status), JSON.stringify(outsideApproval.body));

  const created = [];
  for (const line of lines) {
    const sameRun = await Promise.all([postEvent(eventBody(line)), postEvent(eventBody(line))]);
    assert.ok(sameRun.every(result => result.status === 201), JSON.stringify(sameRun));
    const [first, again] = sameRun.map(result => result.body.data);
    assert.equal(first.exclude_kqd_from_tt_snapshot, 0);
    assert.equal(again.exclude_kqd_from_tt_snapshot, 0);
    assert.equal(first.id, again.id);
    created.push(first);
    const approvals = await Promise.all([0, 1].map(() =>
      h.request('POST', `${eventsUrl}/${first.id}/approve`, { token: state['gc-manager'] })));
    assert.deepEqual(approvals.map(result => result.status).sort(), [200, 409]);
    if (created.length === 1) {
      const unlinkedRun = await approveReports([ids[2]]);
      assert.equal(unlinkedRun.status, 422, JSON.stringify(unlinkedRun.body));
      assert.equal(unlinkedRun.body.code, 'MACHINE_EVENT_REQUIRED');
    }
  }
  assert.equal(new Set(created.map(run => run.id)).size, 3);
  const outsideLink = await h.request('POST', `${eventsUrl}/${created[0].id}/link-participants`, {
    token: state['gc-other'], body: { temp_machine_line_ids: [lines[0].id] }
  });
  assert.equal(outsideLink.status, 403, JSON.stringify(outsideLink.body));
  const [[eventCount]] = await state.db.query('SELECT COUNT(*) count FROM machine_production_events');
  assert.equal(Number(eventCount.count), 3);
  const [[eventApprovalsAudited]] = await state.db.query(`SELECT COUNT(*) count FROM activity_logs
    WHERE action='MACHINE_EVENT_APPROVED' AND entity_type='machine_production_event' AND entity_id=?`, [String(created[0].id)]);
  assert.equal(Number(eventApprovalsAudited.count), 1);

  const approvals = await Promise.all([approveReports(ids), approveReports(ids)]);
  assert.ok(approvals.some(result => result.status === 200), JSON.stringify(approvals));
  assert.ok(approvals.every(result => [200, 409].includes(result.status)), JSON.stringify(approvals));
  const [approved] = await state.db.query('SELECT id,source_temp_id FROM production_reports ORDER BY id');
  assert.deepEqual(approved.map(report => report.source_temp_id).sort(), ids.slice().sort());

  const reportUrl = `/api/production/${approved[0].id}`;
  const original = await h.request('GET', reportUrl, { token: state['gc-manager'] });
  assert.equal(original.status, 200, JSON.stringify(original.body));
  const patch = { note: 'Synthetic edit', reason: 'GC integration note edit', expected_updated_at: original.body.data.updated_at };
  const stale = await h.request('PUT', reportUrl, { token: state['gc-manager'], body: { ...patch, expected_updated_at: '2020-01-01T00:00:00.000Z' } });
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  const noteEdits = await Promise.all([0, 1].map(() =>
    h.request('PUT', reportUrl, { token: state['gc-manager'], body: patch })));
  assert.deepEqual(noteEdits.map(result => result.status).sort(), [200, 409], JSON.stringify(noteEdits));
  const [[reportEditsAudited]] = await state.db.query(`SELECT COUNT(*) count FROM activity_logs
    WHERE action='REPORT_UPDATED' AND entity_type='approved_report' AND entity_id=?`, [String(approved[0].id)]);
  assert.equal(Number(reportEditsAudited.count), 1);

  const event = await h.request('GET', `${eventsUrl}/${created[0].id}`, { token: state['gc-manager'] });
  assert.equal(event.body.data.exclude_kqd_from_tt_snapshot,0);
  const eventEdits = await Promise.all([0, 1].map(() =>
    h.request('PUT', `${eventsUrl}/${created[0].id}`, {
      token: state['gc-manager'], body: { physical_ok_quantity: 175, machine_time_hours: 2.5, expected_updated_at: event.body.data.updated_at }
    })));
  assert.deepEqual(eventEdits.map(result => result.status).sort(), [200, 409], JSON.stringify(eventEdits));
  const changed = eventEdits.find(result => result.status === 200);
  assert.equal(Number(changed.body.data.maximum_output), 250);
  assert.equal(Number(changed.body.data.physical_counted_output), 175);
  assert.equal(changed.body.data.exclude_kqd_from_tt_snapshot,0);
  assert.equal(eventEdits.find(result => result.status === 409).body.code, 'MACHINE_EVENT_VERSION_CONFLICT');

  const payload = await excel(workDate);
  assert.equal(payload.status, 200, JSON.stringify(payload.body));
  const gc = payload.body.data.processes.GC;
  assert.equal(gc.reports.length, 3);
  const report = gc.reports.find(item => Number(item.id) === approved[0].id);
  assert.equal(report.note, 'Synthetic edit');
  assert.equal(Number(report.machineLines[0].counted_output), 150);
  assert.equal(Number(report.machineLines[0].machine_time_hours), 2);
  const physical = gc.physicalMachineEvents.find(item => Number(item.id) === Number(created[0].id));
  assert.equal(Number(physical.machine_time_hours), 2.5);
  assert.equal(Number(physical.physical_counted_output), 175);
});

test('historical GC snapshots preserve both worker credits and one physical total in API and Excel data', opts, async () => {
  const [event] = await state.db.query(`INSERT INTO machine_production_events
    (process_id,machine_id,machine_code,product_code,work_date,shift,physical_ok_quantity,
    physical_counted_output,physical_total_output,machine_time_hours,maximum_output,standard_output,exclude_kqd_from_tt_snapshot,status,created_by)
    VALUES (1,5,'5','SYNTH-X',?,'A',600,600,600,8,800,100,1,'approved',?)`,
  [historicalDate, state.worker.userId]);
  for (const [worker, hours] of [[state.worker, 5], [state.historicalWorker, 4]]) {
    const [report] = await state.db.query(`INSERT INTO production_reports
      (worker_id,process_id,work_date,shift,operation_mode,machine_no,product_name,total_time,actual_time,
      deduction_time,standard_output,training_percent_snapshot,actual_output,tt_ok,tt_ng,status)
      VALUES (?,1,?,'A','MACHINE','5','SYNTH-X',?,?,0,100,100,600,600,0,'approved')`,
    [worker.workerId, historicalDate, hours, hours]);
    await state.db.query(`INSERT INTO production_report_machine_lines
      (report_id,machine_event_id,machine_id,machine_code,product_code,machine_time_hours,
      standard_output,ok_quantity,ng_quantity,maximum_output,counted_output,earned_standard_hours,sort_order)
      VALUES (?,?,5,'5','SYNTH-X',?,100,600,0,800,600,6,1)`, [report.insertId, event.insertId, hours]);
  }

  const dashboard = await h.request('GET', `/api/dashboard/summary?from=${historicalDate}&to=${historicalDate}&process_id=1`,
    { token: state['gc-admin'] });
  assert.equal(dashboard.status, 200, JSON.stringify(dashboard.body));
  const { machine_performance: physical, machine_summary: machines, worker_summary: workers } = dashboard.body.data;
  assert.deepEqual([physical.gross_machine_hours, physical.physical_deduction_hours, physical.net_machine_hours, physical.total_machine_hours, physical.counted_output], [8, null, null, null, 600], JSON.stringify({ physical, machines, workers, historicalDate }));
  assert.deepEqual(machines.map(row => [row.machine_hours, row.counted_output]), [[null, 600]]);
  assert.deepEqual(workers.map(row => [row.worker_hours, row.actual_output]).sort(), [[4, 600], [5, 600]]);

  const payload = await excel(historicalDate);
  assert.equal(payload.status, 200, JSON.stringify(payload.body));
  const gc = payload.body.data.processes.GC;
  const events = gc.physicalMachineEvents.filter(row => Number(row.id) === event.insertId);
  assert.deepEqual(events.map(row => [Number(row.machine_time_hours), Number(row.physical_counted_output)]), [[8, 600]]);
  const reports = gc.reports.filter(row => row.machineLines.some(line => Number(line.machine_event_id) === event.insertId));
  assert.deepEqual(reports.map(row => [row.machineAccounting.grossHours,
    Number(row.machineLines[0].machine_time_hours), Number(row.machineLines[0].counted_output)]).sort(),
  [[0, 4, 600], [8, 5, 600]]);
  // Actual SQL -> authenticated export API -> production Desktop XLSX renderer.
  const ExcelJS=require('../../../desktop/node_modules/exceljs');
  const {buildProcessWorkbookLocal}=require('../../../desktop/electron/monthlyWorkbookLocal.cjs');
  const verifyWorkbook=async(expected)=>{
    const response=await excel(historicalDate);
    assert.equal(response.status,200,JSON.stringify(response.body));
    const data=response.body.data;
    const event=data.processes.GC.physicalMachineEvents.find(x=>Number(x.id)===eventId);
    assert.ok(event);
    assert.equal(event.physical_deduction_hours==null?null:Number(event.physical_deduction_hours),expected);
    const result=await buildProcessWorkbookLocal({date:historicalDate,payload:data,processCode:'GC'});
    const wb=new ExcelJS.Workbook();await wb.xlsx.load(result.buffer);
    const sheet=wb.getWorksheet('_KTC_MACHINE_EVENTS');assert.equal(sheet.state,'veryHidden');
    const rows=[];sheet.eachRow((row,n)=>{if(n>1&&Number(row.getCell(1).value)===eventId)rows.push(row);});
    assert.equal(rows.length,1);assert.equal(rows[0].getCell(15).value,expected);
  };
  const eventId=Number(event.insertId);
  await verifyWorkbook(null);
  // Use the actual accounting model on the guarded database, not a fabricated export payload.
  const {updatePhysicalDeduction}=require('../../models/gcAccountingModel');
  for(const amount of [0,0.75]){
    const conn=await state.db.getConnection();
    try{await conn.beginTransaction();await updatePhysicalDeduction(conn,eventId,amount);await conn.commit();}
    catch(e){await conn.rollback();throw e;}finally{conn.release();}
    await verifyWorkbook(amount);
  }
  const [credits]=await state.db.query('SELECT machine_time_hours,deduction_time_hours FROM production_report_machine_lines WHERE machine_event_id=? ORDER BY machine_time_hours',[eventId]);
  assert.deepEqual(credits.map(x=>Number(x.machine_time_hours)),[4,5]);
  console.log('TASK18_GC_DB_API_XLSX_PASS');
  // Restore historical unknown for the original legacy assertions below.
  await state.db.query('UPDATE machine_production_events SET physical_deduction_hours=NULL WHERE id=?',[eventId]);
  const legacy = await h.request('GET', `${eventsUrl}/${event.insertId}`, { token: state['gc-manager'] });
  assert.equal(legacy.status,200,JSON.stringify(legacy.body));
  assert.equal(legacy.body.data.exclude_kqd_from_tt_snapshot,1);
  assert.equal(legacy.body.data.physical_deduction_hours,null);
  // The export allocates a shared event once across worker rows, while retaining both worker credits.
  assert.equal(reports.reduce((sum,row)=>sum+row.machineAccounting.grossHours,0),8);
  assert.equal(reports.find(row=>row.machineAccounting.grossHours===8).machineAccounting.netHours,null);
});

test('failed GC event approval rolls back status and leaves no approval audit', opts, async () => {
  const date = h.vnDate(-4);
  const submitted = await h.submitReport(state.workerToken, {
    ...reportBody('gc02-approval-audit-rollback', ['SYNTH-X']), work_date: date
  });
  assert.equal(submitted.status, 201, JSON.stringify(submitted.body));
  const [[line]] = await state.db.query(`SELECT id,product_code FROM production_temp_machine_lines WHERE temp_report_id=?`, [submitted.body.id]);
  const created = await postEvent({
    ...eventBody(line), work_date: date
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = Number(created.body.data.id);
  await state.db.query('RENAME TABLE activity_logs TO activity_logs_gc_backup');
  let approval;
  try {
    approval = await h.request('POST', `${eventsUrl}/${id}/approve`, { token: state['gc-manager'] });
  } finally {
    await state.db.query('RENAME TABLE activity_logs_gc_backup TO activity_logs');
  }
  assert.equal(approval.status, 500, JSON.stringify(approval.body));
  const [[event]] = await state.db.query('SELECT status FROM machine_production_events WHERE id=?', [id]);
  assert.equal(event.status, 'pending');
  const [[audit]] = await state.db.query(`SELECT COUNT(*) count FROM activity_logs
    WHERE action='MACHINE_EVENT_APPROVED' AND entity_type='machine_production_event' AND entity_id=?`, [String(id)]);
  assert.equal(Number(audit.count), 0);
});

test('a unique unclaimed legacy event can still be linked during GC approval', opts, async () => {
  const date = h.vnDate(-3);
  const submitted = await h.submitReport(state.workerToken, {
    ...reportBody('gc02-legacy-match', ['SYNTH-X']), work_date: date
  });
  assert.equal(submitted.status, 201, JSON.stringify(submitted.body));
  const [event] = await state.db.query(`INSERT INTO machine_production_events
    (process_id,machine_id,machine_code,product_code,work_date,shift,physical_ok_quantity,
    physical_counted_output,physical_total_output,machine_time_hours,maximum_output,standard_output,exclude_kqd_from_tt_snapshot,status,created_by)
    VALUES (1,5,'5','SYNTH-X',?,'A',150,150,150,2,200,100,0,'approved',?)`, [date, state.worker.userId]);
  const approved = await approveReports([submitted.body.id]);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const [[line]] = await state.db.query('SELECT machine_event_id FROM production_report_machine_lines WHERE report_id=?',
    [approved.body.data.approved_ids[0]]);
  assert.equal(Number(line.machine_event_id), event.insertId);
});

test('GC duration edits, restore, capacity races and rejected resubmits remain atomic', opts, async () => {
  const date=h.vnDate(-5);
  const line=hours=>({machine_id:6,machine_code:'ML6',product_code:'SYNTH-X',machine_time_hours:hours,standard_output:100,ok_quantity:150,ng_quantity:0,defects:[],deductions:[]});
  const body=(id,hours,d=date)=>({...reportBody(id,['SYNTH-X']),work_date:d,machine_no:'ML6',total_time:hours,actual_time:hours,machine_lines:[line(hours)]});
  const barrier = require('./auditBarrier.cjs').databaseAuditBarrier(state.db);
  const successes = [], rejections = [];
  // Do not serialize competing HTTP requests: each independently waits for its own
  // post-response generic audit only after its real transaction has completed.
  const mutation = async (method, url, options, entityType, entityId = null) => {
    const result = await h.request(method, url, options);
    const expected = {requestId:result.headers.get('x-request-id'),entityType,entityId,
      action:method==='POST'?'CREATE':'UPDATE',status:result.status};
    if(result.status>=200 && result.status<300){
      await barrier.wait(expected);
      successes.push(expected);
    }else if(result.status===409 || result.status===422){
      await barrier.assertAbsent(expected);
      rejections.push(expected);
    }
    return result;
  };
  const submit=(token,id,hours,d=date)=>mutation('POST','/api/production-temp',{token,body:body(id,hours,d)},'temp_report');
  const read=async(id,approved=false)=>{
    const table=approved?'production_reports':'production_reports_temp';
    const child=approved?'production_report_machine_lines':'production_temp_machine_lines';
    const fk=approved?'report_id':'temp_report_id';
    const [[report]]=await state.db.query('SELECT * FROM '+table+' WHERE id=?',[id]);
    const [lines]=await state.db.query('SELECT * FROM '+child+' WHERE '+fk+'=? ORDER BY id',[id]);
    const [versions]=await state.db.query('SELECT * FROM report_versions WHERE report_type=? AND report_id=? ORDER BY version_no',[approved?'approved':'temp',id]);
    const [audit]=await state.db.query('SELECT * FROM activity_logs WHERE entity_type=? AND entity_id=? ORDER BY id',[approved?'approved_report':'temp_report',String(id)]);
    const eventIds = [...new Set(lines.map(line=>line.machine_event_id).filter(id=>id!=null))];
    const [physicalEvents] = eventIds.length ? await state.db.query(
      'SELECT * FROM machine_production_events WHERE id IN ('+eventIds.map(()=>'?').join(',')+') ORDER BY id', eventIds) : [[]];
    // Approved semantic audit uses approved_report; generic HTTP audit uses
    // production_report (restore's inferred entity ID is the version number).
    // Keep semantic count assertions and capture generic rows separately by path.
    const [httpAudit] = approved ? await state.db.query(
      "SELECT * FROM activity_logs WHERE entity_type='production_report' AND (JSON_UNQUOTE(JSON_EXTRACT(metadata_json,'$.path'))=? OR JSON_UNQUOTE(JSON_EXTRACT(metadata_json,'$.path')) LIKE ?) ORDER BY id",
      ['/api/production/'+id,'/api/production/'+id+'/versions/%/restore']) : [[]];
    return {report,lines,versions,audit,physicalEvents,httpAudit};
  };
  const edit=(id,token,hours,snapshot,approved=false)=>mutation('PUT',(approved?'/api/production/':'/api/production-temp/')+id,{token,body:{
    expected_updated_at:snapshot.report.updated_at,reason:'Synthetic duration lifecycle',
    machine_lines:[approved?{id:snapshot.lines[0].id,machine_time_hours:hours}:line(hours)]
  }},approved?'production_report':'temp_report',id);
  const rejectCapacity=result=>{assert.equal(result.status,422,JSON.stringify(result.body));assert.equal(result.body.code,'MACHINE_WORKER_LIMIT_EXCEEDED');};
  const checkHours=(snapshot,hours)=>{assert.equal(Number(snapshot.lines[0].machine_time_hours),hours);assert.equal(snapshot.lines[0].participation_start_at,null);assert.equal(snapshot.lines[0].participation_end_at,null);};
  const anchor=await submit(state.workerToken,'gc02-duration-anchor',6);
  const target=await submit(state.secondWorkerToken,'gc02-duration-target',2);
  assert.deepEqual([anchor.status,target.status],[201,201]);assert.ok(target.body.id);
  const id=target.body.id;
  assert.equal((await edit(id,state.secondWorkerToken,6,await read(id))).status,200);
  const full=await read(id);checkHours(full,6);
  rejectCapacity(await edit(id,state.secondWorkerToken,7,full));assert.deepEqual(await read(id),full);
  const approval=await mutation('POST','/api/production-temp/approve-selected',{token:state['gc-manager'],body:{ids:[id]}},'temp_report');assert.equal(approval.status,200,JSON.stringify(approval.body));
  const approvedId=approval.body.data.approved_ids[0];assert.ok(approvedId);
  const original=await read(approvedId,true);checkHours(original,6);
  assert.equal((await edit(approvedId,state['gc-manager'],2,original,true)).status,200);
  const reduced=await read(approvedId,true);checkHours(reduced,2);
  for(const key of ['machine_event_id','ok_quantity','ng_quantity'])assert.equal(reduced.lines[0][key],original.lines[0][key],key);
  rejectCapacity(await edit(approvedId,state['gc-manager'],7,reduced,true));assert.deepEqual(await read(approvedId,true),reduced);
  const version=reduced.versions.find(v=>Number((typeof v.snapshot_json==='string'?JSON.parse(v.snapshot_json):v.snapshot_json)?.machineLines?.[0]?.line?.machine_time_hours)===6);
  assert.ok(version,'historical six-hour snapshot required');
  const restore=snapshot=>mutation('POST','/api/production/'+approvedId+'/versions/'+version.version_no+'/restore',{token:state['gc-manager'],body:{expected_updated_at:snapshot.report.updated_at,reason:'Synthetic duration restore'}},'production_report',version.version_no);
  const [physicalBefore]=await state.db.query('SELECT * FROM machine_production_events ORDER BY id');
  const restored=await restore(reduced);assert.equal(restored.status,200,JSON.stringify(restored.body));
  const restoredState=await read(approvedId,true);checkHours(restoredState,6);
  assert.equal(restoredState.versions.length,reduced.versions.length+2);assert.equal(restoredState.audit.length,reduced.audit.length+1);
  assert.equal((await edit(approvedId,state['gc-manager'],2,restoredState,true)).status,200);
  const beforeRace=await read(approvedId,true);
  const [rr,sr]=await Promise.all([restore(beforeRace),submit(state.thirdWorkerToken,'gc02-duration-restore-race',4)]);
  assert.ok((rr.status===200&&sr.status===422)||(rr.status===422&&sr.status===201),JSON.stringify({rr,sr}));
  if(rr.status===422){rejectCapacity(rr);assert.deepEqual(await read(approvedId,true),beforeRace);}
  else {rejectCapacity(sr);assert.equal((await edit(approvedId,state['gc-manager'],2,await read(approvedId,true),true)).status,200);assert.equal((await submit(state.thirdWorkerToken,'gc02-duration-forced-claim',4)).status,201);}
  const blocked=await read(approvedId,true);rejectCapacity(await restore(blocked));assert.deepEqual(await read(approvedId,true),blocked);
  const capacity=n=>mutation('PUT','/api/admin/master/machines/6',{token:state['gc-admin'],body:{max_workers_per_machine:n}},'machine',6);
  assert.equal((await capacity(2)).status,200);
  const [restoreRace,reduceRace]=await Promise.all([restore(blocked),capacity(1)]);
  assert.ok((restoreRace.status===200&&reduceRace.status===409)||(restoreRace.status===422&&reduceRace.status===200),JSON.stringify({restoreRace,reduceRace}));
  if(restoreRace.status===200){assert.equal(reduceRace.body.code,'GC_MACHINE_CAPACITY_REDUCTION_CONFLICT');assert.equal((await edit(approvedId,state['gc-manager'],2,await read(approvedId,true),true)).status,200);assert.equal((await capacity(1)).status,200);}
  else {rejectCapacity(restoreRace);assert.deepEqual(await read(approvedId,true),blocked);}
  const capacityFirst=await read(approvedId,true);rejectCapacity(await restore(capacityFirst));assert.deepEqual(await read(approvedId,true),capacityFirst);
  assert.equal((await capacity(2)).status,200);assert.equal((await restore(capacityFirst)).status,200);
  const overlap=await read(approvedId,true);const denied=await capacity(1);assert.equal(denied.status,409);assert.equal(denied.body.code,'GC_MACHINE_CAPACITY_REDUCTION_CONFLICT');assert.deepEqual(await read(approvedId,true),overlap);
  assert.equal((await edit(approvedId,state['gc-manager'],2,overlap,true)).status,200);assert.equal((await capacity(1)).status,200);
  const [physicalAfter]=await state.db.query('SELECT * FROM machine_production_events ORDER BY id');assert.deepEqual(physicalAfter,physicalBefore);
  const concurrentDate=h.vnDate(-6);
  const [a,b,c]=await Promise.all([submit(state.workerToken,'gc02-duration-race-a',4,concurrentDate),submit(state.secondWorkerToken,'gc02-duration-race-b',2,concurrentDate),submit(state.thirdWorkerToken,'gc02-duration-race-c',2,concurrentDate)]);
  assert.deepEqual([a.status,b.status,c.status],[201,201,201]);
  const bs=await read(b.body.id),cs=await read(c.body.id);
  const results=await Promise.all([edit(b.body.id,state.secondWorkerToken,6,bs),edit(c.body.id,state.thirdWorkerToken,6,cs)]);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,422]);rejectCapacity(results.find(x=>x.status===422));
  const afterB=await read(b.body.id),afterC=await read(c.body.id);
  assert.equal(Number(afterB.lines[0].machine_time_hours)+Number(afterC.lines[0].machine_time_hours),8);
  assert.deepEqual(results[0].status===422?afterB:afterC,results[0].status===422?bs:cs);
  const rejectedDate=h.vnDate(-7);
  const rejected=await submit(state.workerToken,'gc02-duration-rejected',6,rejectedDate);assert.equal(rejected.status,201);
  const reject=()=>mutation('POST','/api/production-temp/reject-selected',{token:state['gc-manager'],body:{ids:[rejected.body.id],reason:'Synthetic capacity lifecycle'}},'temp_report');
  assert.equal((await reject()).status,200);
  assert.equal((await edit(rejected.body.id,state.workerToken,6,await read(rejected.body.id))).status,200);
  assert.equal((await reject()).status,200);
  assert.equal((await submit(state.secondWorkerToken,'gc02-duration-rejected-claim',12,rejectedDate)).status,201);
  const rejectedState=await read(rejected.body.id);rejectCapacity(await edit(rejected.body.id,state.workerToken,6,rejectedState));assert.deepEqual(await read(rejected.body.id),rejectedState);
  assert.equal(rejectedState.report.status,'rejected');
  assert.equal(rejectedState.audit.filter(x=>x.action==='TEMP_REPORT_RESUBMITTED').length,1);
  assert.ok(state.fourthWorkerToken);
  // Re-read after all later requests so late duplicates and unexpected successful
  // mutation audits from rejected requests cannot hide behind the first snapshot.
  for(const expected of successes) await barrier.assertPresent(expected);
  for(const expected of rejections) await barrier.assertAbsent(expected);
  console.log('TASK16_GC_ATOMIC_AUDIT_BARRIER_PASS', {successes:successes.length,rejections:rejections.length});
});

test('GC accepts four distinct machines and rejects a fifth across reports',opts,async()=>{
  const date=h.vnDate(-8);
  await state.db.query("INSERT INTO machines (id,process_id,machine_code,machine_name,gc_work_type,is_automatic,max_workers_per_machine,output_basis) VALUES (7,1,'ML7','Synthetic 7','LONG',0,1,'PRODUCT'),(8,1,'ML8','Synthetic 8','LONG',0,1,'PRODUCT'),(9,1,'ML9','Synthetic 9','LONG',0,1,'PRODUCT')");
  for(const [id,code] of [[6,'ML6'],[7,'ML7'],[8,'ML8'],[9,'ML9'],[5,'5']]){
    const body=reportBody('gc02-four-machine-'+id,['SYNTH-X']);
    body.work_date=date;body.machine_no=code;body.machine_lines[0].machine_id=id;body.machine_lines[0].machine_code=code;
    const result=await h.submitReport(state.fourthWorkerToken,body);
    assert.equal(result.status,id===5?422:201,JSON.stringify(result.body));
    if(id!==5)assert.ok(result.body.id);else assert.equal(result.body.code,'MACHINE_WORKER_LIMIT_EXCEEDED');
  }
  const [[row]]=await state.db.query("SELECT COUNT(DISTINCT ml.machine_id) machines,SUM(ml.machine_time_hours) hours FROM production_temp_machine_lines ml JOIN production_reports_temp r ON r.id=ml.temp_report_id WHERE r.worker_id=? AND r.work_date=? AND r.shift='A' AND r.status='pending'",[state.fourthWorker.workerId,date]);
  assert.equal(Number(row.machines),4);assert.equal(Number(row.hours),8);
});

test('GC approved PRODUCT oracle is exposed by Worker, Manager, Dashboard and Monthly API', opts, async () => {
  // Isolated approved historical snapshot; no overlap with the lifecycle dates.
  const date=h.vnDate(-10);
  const worker=await h.createUser(state.db,{username:'gc-oracle-worker',role:'worker',workerCode:'9105',processCodes:['GC'],trainingPercent:100});
  const login=await h.loginWorker('9105');
  assert.ok(login.token);
  const [[standard]]=await state.db.query("SELECT id FROM product_standard_versions WHERE process_id=1 AND product_code='SYNTH-X' AND version_no=1");
  assert.ok(standard.id);
  const [insert]=await state.db.query(`INSERT INTO production_reports
    (worker_id,process_id,work_date,shift,operation_mode,product_name,total_time,actual_time,deduction_time,
     standard_output,standard_version_id,training_percent_snapshot,actual_output,tt_ok,tt_ng,kqd_tuot,status)
    VALUES (?,1,?,'A','MANUAL','SYNTH-X',5,4,1,100,?,50,200,185,15,5,'approved')`,[worker.workerId,date,standard.id]);
  const id=insert.insertId;
  const assertSnapshot = row => {
    assert.ok(row,'approved oracle row missing');
    assert.deepEqual(['total_time','deduction_time','actual_time','standard_output','training_percent_snapshot','actual_output','tt_ok','tt_ng'].map(k=>Number(row[k])),[5,1,4,100,50,200,185,15]);
    assert.equal(Number(row.standard_version_id),Number(standard.id));
    assert.equal(Number(row.kqd_tuot),5);
  };
  const workerDetail=await h.request('GET','/api/production/'+id,{token:login.token});
  assert.equal(workerDetail.status,200,JSON.stringify(workerDetail.body));
  assertSnapshot(workerDetail.body.data);
  const query='date_from='+date+'&date_to='+date+'&process_id=1&search=9105';
  const manager=await h.request('GET','/api/production?'+query,{token:state['gc-manager']});
  assert.equal(manager.status,200,JSON.stringify(manager.body));
  assertSnapshot(manager.body.data.find(row=>Number(row.id)===id));
  const monthly=await h.request('GET','/api/production?'+query+'&monthly_worker_summary=1',{token:state['gc-manager']});
  assert.equal(monthly.status,200,JSON.stringify(monthly.body));
  const score=monthly.body.gc_monthly_summary.find(row=>Number(row.worker_id)===worker.workerId);
  assert.ok(score);
  assert.deepEqual([score.planned_output,score.actual_output,score.percent,score.score],[200,200,100,25]);
  const dashboard=await h.request('GET','/api/dashboard/summary?from='+date+'&to='+date+'&process_id=1',{token:state['gc-admin']});
  assert.equal(dashboard.status,200,JSON.stringify(dashboard.body));
  const data=dashboard.body.data;
  const summary=data.worker_summary.find(row=>Number(row.worker_id)===worker.workerId);
  assert.ok(summary);
  assert.deepEqual([summary.planned_output,summary.actual_output,summary.worker_hours,summary.completion_percent],[200,200,4,100]);
  assert.deepEqual([data.total_ok,data.total_ng],[185,15]);
  assert.equal(data.plan_summary.find(row=>row.process_id===1).planned_quantity,200);
  assert.equal(data.machine_performance.counted_output,0,'manual worker credit is not a physical machine event');
});

test('strict schema GC group-era monthly independent deductions, shared physical event and NULL/zero parity',opts,async()=>{
 const date=h.vnDate(-12), n=v=>v==null?null:Number(v);
 const [[column]]=await state.db.query("SELECT IS_NULLABLE,COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='machine_production_events' AND COLUMN_NAME='exclude_kqd_from_tt_snapshot'");
 assert.deepEqual([column.IS_NULLABLE,column.COLUMN_DEFAULT],['NO',null]);
 const [[mode]]=await state.db.query('SELECT @@SESSION.sql_mode AS mode');
 assert.match(mode.mode,/STRICT_(TRANS|ALL)_TABLES/);
 const [event]=await state.db.query(`INSERT INTO machine_production_events
 (process_id,machine_id,machine_code,product_code,work_date,shift,physical_ok_quantity,physical_counted_output,physical_total_output,machine_time_hours,physical_deduction_hours,maximum_output,standard_output,exclude_kqd_from_tt_snapshot,status,created_by)
 VALUES (1,5,'5','SYNTH-X',?,'A',145,145,145,8,.5,800,100,0,'approved',?)`,[date,state.worker.userId]);
 const fixtures=[[state.worker,4,1,100,65],[state.historicalWorker,4,2,50,80]];
 for(const [worker,gross,deduction,training,output] of fixtures){
   const requestId='gc02-monthly-'+worker.workerId;
   await state.db.query('INSERT INTO gc_worker_report_groups (worker_id,gc_group_request_id,process_id,work_date,shift,worker_total_hours,worker_deduction_hours) VALUES (?,?,1,?,\'A\',?,?)',[worker.workerId,Buffer.from(requestId),date,6,.25]);
   const [r]=await state.db.query(`INSERT INTO production_reports
   (worker_id,process_id,work_date,shift,operation_mode,machine_no,product_name,total_time,actual_time,deduction_time,standard_output,training_percent_snapshot,actual_output,tt_ok,tt_ng,status,extra_data)
   VALUES (?,1,?,'A','MACHINE','5','SYNTH-X',0,0,0,100,?,?,?,0,'approved',?)`,[worker.workerId,date,training,output,output,JSON.stringify({gc_group_request_id:requestId})]);
   await state.db.query(`INSERT INTO production_report_machine_lines
   (report_id,machine_event_id,machine_id,machine_code,product_code,machine_time_hours,deduction_time_hours,standard_output,ok_quantity,ng_quantity,maximum_output,counted_output,earned_standard_hours,sort_order)
   VALUES (?,?,5,'5','SYNTH-X',?,?,100,?,0,?,?,?,1)`,[r.insertId,event.insertId,gross,deduction,output,gross*100,output,output/100]);
 }
 const query='date_from='+date+'&date_to='+date+'&process_id=1&monthly_worker_summary=1';
 const monthly=await h.request('GET','/api/production?'+query,{token:state['gc-manager']});
 assert.equal(monthly.status,200,JSON.stringify(monthly.body));
 const dash=await h.request('GET','/api/dashboard/summary?from='+date+'&to='+date+'&process_id=1',{token:state['gc-admin']});
 assert.equal(dash.status,200,JSON.stringify(dash.body));
 const pick=(rows,worker)=>{const r=rows.find(x=>Number(x.worker_id)===worker.workerId);assert.ok(r);return [r.worker_hours,r.worker_deduction_hours,r.planned_output,r.actual_output].map(n);};
 for(const [worker,gross,deduction,training,output] of fixtures){
   const expected=[gross,deduction,(gross-deduction)*100*training/100,output];
   assert.deepEqual(pick(monthly.body.gc_monthly_summary,worker),expected);
   assert.deepEqual(pick(dash.body.data.gc_monthly_summary,worker),expected);
 }
 const phys=dash.body.data.machine_performance;
 assert.deepEqual([phys.gross_machine_hours,phys.physical_deduction_hours,phys.net_machine_hours,phys.counted_output].map(n),[8,.5,7.5,145]);
 const [groups]=await state.db.query('SELECT worker_total_hours,worker_deduction_hours FROM gc_worker_report_groups WHERE work_date=? AND shift=\'A\'',[date]);
 assert.deepEqual(groups.map(g=>[n(g.worker_total_hours),n(g.worker_deduction_hours)]),[[6,.25],[6,.25]]);
 const [eventRows]=await state.db.query('SELECT physical_deduction_hours,exclude_kqd_from_tt_snapshot FROM machine_production_events WHERE id=?',[event.insertId]);
 assert.deepEqual(eventRows.map(e=>[n(e.physical_deduction_hours),n(e.exclude_kqd_from_tt_snapshot)]),[[.5,0]]);
 console.log('TASK16_GC_STRICT_MONTHLY_PARITY_PASS');
});

test('GC notification scoped delivery persists actual approval deep link',opts,async()=>{
  const date=h.vnDate(-3);
  const submitted=await h.submitReport(state.workerToken,{...reportBody('gc02-notification-only',['SYNTH-X']),work_date:date,machine_no:'ML6',machine_lines:[{machine_id:6,machine_code:'ML6',product_code:'SYNTH-X',machine_time_hours:2,standard_output:100,ok_quantity:150,ng_quantity:0,defects:[],deductions:[]}]});
  assert.equal(submitted.status,201,JSON.stringify(submitted.body));
  const approved=await approveReports([submitted.body.id]);
  assert.equal(approved.status,200,JSON.stringify(approved.body));
  const id=approved.body.data.approved_ids[0];assert.ok(id);
  const deadline=Date.now()+5000;
  let rows=[];
  do {
    [rows]=await state.db.query("SELECT user_id,link_url,entity_type,entity_id FROM notifications WHERE user_id=? AND entity_type='approved_report' AND entity_id=?",[state.worker.userId,id]);
    if(rows.length)break;
    await new Promise(resolve=>setTimeout(resolve,50));
  }while(Date.now()<deadline);
  assert.equal(rows.length,1);
  assert.equal(rows[0].link_url,'/worker/history/'+id+'?source=approved');
  assert.equal(Number(rows[0].entity_id),Number(id));
  console.log('TASK18_NOTIFICATION_ACTUAL_DELIVERY_PASS');
});
