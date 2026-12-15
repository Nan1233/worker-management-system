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
    execFileSync(process.execPath, [
      path.resolve(__dirname, '../../../scripts/zero-cost/extract-synthetic-schema.cjs'), schema
    ]);
    const { verifyIdentity } = require('./disposableGuard.cjs');
    const tables = await verifyIdentity(connection, env.KTC_IT_DB_NAME);
    assert.equal(tables.length, 0, 'GC integration requires a fresh empty database apart from its disposable marker');
    await connection.query(fs.readFileSync(schema, 'utf8'));
    await connection.query("ALTER TABLE machines ADD COLUMN gc_work_type VARCHAR(10) NULL");
    await connection.query("ALTER TABLE production_temp_machine_lines DROP COLUMN participation_start_at, DROP COLUMN participation_end_at");
    await connection.query("ALTER TABLE production_report_machine_lines DROP COLUMN participation_start_at, DROP COLUMN participation_end_at");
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
  await h.request('GET', '/api/health/ready');
  state.worker = await h.createUser(state.db, { username: 'gc-synthetic-1', role: 'worker', workerCode: '9101', processCodes: ['GC'] });
  state.historicalWorker = await h.createUser(state.db, { username: 'gc-synthetic-2', role: 'worker', workerCode: '9102', processCodes: ['GC'], trainingPercent: 50 });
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
  const eventEdits = await Promise.all([0, 1].map(() =>
    h.request('PUT', `${eventsUrl}/${created[0].id}`, {
      token: state['gc-manager'], body: { physical_ok_quantity: 175, machine_time_hours: 2.5, expected_updated_at: event.body.data.updated_at }
    })));
  assert.deepEqual(eventEdits.map(result => result.status).sort(), [200, 409], JSON.stringify(eventEdits));
  const changed = eventEdits.find(result => result.status === 200);
  assert.equal(Number(changed.body.data.maximum_output), 250);
  assert.equal(Number(changed.body.data.physical_counted_output), 175);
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
    VALUES (1,5,'5','SYNTH-X',?,'A',600,600,600,8,800,100,0,'approved',?)`,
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
  const submit=(token,id,hours,d=date)=>h.submitReport(token,body(id,hours,d));
  const read=async(id,approved=false)=>{
    const table=approved?'production_reports':'production_reports_temp';
    const child=approved?'production_report_machine_lines':'production_temp_machine_lines';
    const fk=approved?'report_id':'temp_report_id';
    const [[report]]=await state.db.query('SELECT * FROM '+table+' WHERE id=?',[id]);
    const [lines]=await state.db.query('SELECT * FROM '+child+' WHERE '+fk+'=? ORDER BY id',[id]);
    const [versions]=await state.db.query('SELECT * FROM report_versions WHERE report_type=? AND report_id=? ORDER BY version_no',[approved?'approved':'temp',id]);
    const [audit]=await state.db.query('SELECT * FROM activity_logs WHERE entity_type=? AND entity_id=? ORDER BY id',[approved?'approved_report':'temp_report',String(id)]);
    return {report,lines,versions,audit};
  };
  const edit=(id,token,hours,snapshot,approved=false)=>h.request('PUT',(approved?'/api/production/':'/api/production-temp/')+id,{token,body:{
    expected_updated_at:snapshot.report.updated_at,reason:'Synthetic duration lifecycle',
    machine_lines:[approved?{id:snapshot.lines[0].id,machine_time_hours:hours}:line(hours)]
  }});
  const rejectCapacity=result=>{assert.equal(result.status,422,JSON.stringify(result.body));assert.equal(result.body.code,'MACHINE_WORKER_LIMIT_EXCEEDED');};
  const checkHours=(snapshot,hours)=>{assert.equal(Number(snapshot.lines[0].machine_time_hours),hours);assert.equal(snapshot.lines[0].participation_start_at,null);assert.equal(snapshot.lines[0].participation_end_at,null);};
  const anchor=await submit(state.workerToken,'gc02-duration-anchor',6);
  const target=await submit(state.secondWorkerToken,'gc02-duration-target',2);
  assert.deepEqual([anchor.status,target.status],[201,201]);assert.ok(target.body.id);
  const id=target.body.id;
  assert.equal((await edit(id,state.secondWorkerToken,6,await read(id))).status,200);
  const full=await read(id);checkHours(full,6);
  rejectCapacity(await edit(id,state.secondWorkerToken,7,full));assert.deepEqual(await read(id),full);
  const approval=await approveReports([id]);assert.equal(approval.status,200,JSON.stringify(approval.body));
  const approvedId=approval.body.data.approved_ids[0];assert.ok(approvedId);
  const original=await read(approvedId,true);checkHours(original,6);
  assert.equal((await edit(approvedId,state['gc-manager'],2,original,true)).status,200);
  const reduced=await read(approvedId,true);checkHours(reduced,2);
  for(const key of ['machine_event_id','ok_quantity','ng_quantity'])assert.equal(reduced.lines[0][key],original.lines[0][key],key);
  rejectCapacity(await edit(approvedId,state['gc-manager'],7,reduced,true));assert.deepEqual(await read(approvedId,true),reduced);
  const version=reduced.versions.find(v=>Number((typeof v.snapshot_json==='string'?JSON.parse(v.snapshot_json):v.snapshot_json)?.machineLines?.[0]?.line?.machine_time_hours)===6);
  assert.ok(version,'historical six-hour snapshot required');
  const restore=snapshot=>h.request('POST','/api/production/'+approvedId+'/versions/'+version.version_no+'/restore',{token:state['gc-manager'],body:{expected_updated_at:snapshot.report.updated_at,reason:'Synthetic duration restore'}});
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
  const capacity=n=>h.request('PUT','/api/admin/master/machines/6',{token:state['gc-admin'],body:{max_workers_per_machine:n}});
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
  const reject=()=>h.request('POST','/api/production-temp/reject-selected',{token:state['gc-manager'],body:{ids:[rejected.body.id],reason:'Synthetic capacity lifecycle'}});
  assert.equal((await reject()).status,200);
  assert.equal((await edit(rejected.body.id,state.workerToken,6,await read(rejected.body.id))).status,200);
  assert.equal((await reject()).status,200);
  assert.equal((await submit(state.secondWorkerToken,'gc02-duration-rejected-claim',12,rejectedDate)).status,201);
  const rejectedState=await read(rejected.body.id);rejectCapacity(await edit(rejected.body.id,state.workerToken,6,rejectedState));assert.deepEqual(await read(rejected.body.id),rejectedState);
  assert.equal(rejectedState.report.status,'rejected');
  assert.equal(rejectedState.audit.filter(x=>x.action==='TEMP_REPORT_RESUBMITTED').length,1);
  assert.ok(state.fourthWorkerToken);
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

test('Task17 shared GC two authenticated workers preserve one event through approved edit and restore into actual XLSX',opts,async()=>{
 for(const [offset,physicalDeduction] of [[-8,0],[-9,null]]){
 const date=h.vnDate(offset);
 const ids=[];
 for(const [token,hours,key] of [[state.workerToken,3,'a'],[state.secondWorkerToken,4,'b']]){
  const body=reportBody('task17-shared-'+offset+'-'+key,['SYNTH-X']);
  body.work_date=date;body.total_time=hours;body.actual_time=hours;body.machine_lines[0].machine_time_hours=hours;
  body.worker_total_hours=hours;body.worker_deduction_hours=key==='a'?0.5:1;
  const submitted=await h.submitReport(token,body);assert.equal(submitted.status,201,JSON.stringify(submitted.body));ids.push(submitted.body.id);
 }
 const [lines]=await state.db.query('SELECT id,product_code FROM production_temp_machine_lines WHERE temp_report_id IN (?,?) ORDER BY id',ids);
 assert.equal(lines.length,2);
 const exclusion=physicalDeduction===0?0:1;
 await state.db.query('UPDATE production_temp_machine_lines SET exclude_kqd_from_tt=? WHERE id IN (?,?)',[exclusion,lines[0].id,lines[1].id]);
 await state.db.query('UPDATE production_temp_machine_lines SET exclude_kqd_from_tt=? WHERE id=?',[1-exclusion,lines[1].id]);
 const [eventsBeforeConflict]=await state.db.query('SELECT * FROM machine_production_events ORDER BY id');
 const [linesBeforeConflict]=await state.db.query('SELECT * FROM production_temp_machine_lines WHERE id IN (?,?) ORDER BY id',[lines[0].id,lines[1].id]);
 const conflict=await postEvent({...eventBody(lines[0]),work_date:date,machine_time_hours:8,temp_machine_line_ids:lines.map(l=>l.id)});
 assert.equal(conflict.status,422,JSON.stringify(conflict.body));assert.equal(conflict.body.code,'MACHINE_EVENT_SNAPSHOT_INVALID');
 const [eventsAfterConflict]=await state.db.query('SELECT * FROM machine_production_events ORDER BY id');assert.deepEqual(eventsAfterConflict,eventsBeforeConflict);
 const [linesAfterConflict]=await state.db.query('SELECT * FROM production_temp_machine_lines WHERE id IN (?,?) ORDER BY id',[lines[0].id,lines[1].id]);assert.deepEqual(linesAfterConflict,linesBeforeConflict);
 await state.db.query('UPDATE production_temp_machine_lines SET exclude_kqd_from_tt=? WHERE id=?',[exclusion,lines[1].id]);
 const created=await postEvent({...eventBody(lines[0]),work_date:date,machine_time_hours:8,physical_deduction_hours:physicalDeduction,temp_machine_line_ids:[lines[0].id]});
 assert.equal(created.status,201,JSON.stringify(created.body));
 const eventId=Number(created.body.data.id);
 const [[initialEvent]]=await state.db.query('SELECT * FROM machine_production_events WHERE id=?',[eventId]);
 assert.equal(Number(initialEvent.exclude_kqd_from_tt_snapshot),exclusion);
 const linked=await h.request('POST',eventsUrl+'/'+eventId+'/link-participants',{token:state['gc-manager'],body:{temp_machine_line_ids:[lines[1].id]}});
 assert.equal(linked.status,200,JSON.stringify(linked.body));
 const approvedEvent=await h.request('POST',eventsUrl+'/'+eventId+'/approve',{token:state['gc-manager']});
 assert.equal(approvedEvent.status,200,JSON.stringify(approvedEvent.body));
 const approved=await approveReports(ids);assert.equal(approved.status,200,JSON.stringify(approved.body));
 const approvedIds=approved.body.data.approved_ids;assert.equal(approvedIds.length,2);
 const url='/api/production/'+approvedIds[0];
 const read=async()=>{const r=await h.request('GET',url,{token:state['gc-manager']});assert.equal(r.status,200);return r.body.data;};
 const groups=async()=>{const [rows]=await state.db.query('SELECT worker_total_hours,worker_deduction_hours FROM gc_worker_report_groups WHERE worker_id IN (?,?) AND work_date=? ORDER BY worker_total_hours',[state.worker.workerId,state.historicalWorker.workerId,date]);return rows.map(r=>[Number(r.worker_total_hours),r.worker_deduction_hours===null?null:Number(r.worker_deduction_hours)]);};
 assert.deepEqual(await groups(),[[3,0.5],[4,1]]);
 const before=await read();
 const [physicalBefore]=await state.db.query('SELECT * FROM machine_production_events WHERE id=?',[eventId]);
 assert.equal(Number(physicalBefore[0].exclude_kqd_from_tt_snapshot),exclusion);
 assert.equal(physicalBefore[0].standard_version_id,initialEvent.standard_version_id);
 assert.equal(physicalBefore[0].machine_standard_id,initialEvent.machine_standard_id);
 const edit=await h.request('PUT',url,{token:state['gc-manager'],body:{note:'Task17 shared edit',reason:'Synthetic shared edit',expected_updated_at:before.updated_at}});
 assert.equal(edit.status,200,JSON.stringify(edit.body));
 const after=await read();
 const [versions]=await state.db.query("SELECT version_no,snapshot_json FROM report_versions WHERE report_type='approved' AND report_id=? ORDER BY version_no",[approvedIds[0]]);
 assert.ok(versions.length);
 const restored=await h.request('POST',url+'/versions/'+versions[0].version_no+'/restore',{token:state['gc-manager'],body:{expected_updated_at:after.updated_at,reason:'Synthetic shared restore'}});
 assert.equal(restored.status,200,JSON.stringify(restored.body));
 assert.deepEqual(await groups(),[[3,0.5],[4,1]]);
 const [physicalAfter]=await state.db.query('SELECT * FROM machine_production_events WHERE id=?',[eventId]);assert.deepEqual(physicalAfter,physicalBefore);
 const [persisted]=await state.db.query('SELECT l.machine_event_id,l.machine_time_hours,r.training_percent_snapshot,r.standard_output FROM production_report_machine_lines l JOIN production_reports r ON r.id=l.report_id WHERE l.report_id IN (?,?) ORDER BY l.machine_time_hours',approvedIds);
 assert.deepEqual(persisted.map(l=>[Number(l.machine_event_id),Number(l.machine_time_hours),Number(l.training_percent_snapshot),Number(l.standard_output)]),[[eventId,3,100,100],[eventId,4,50,100]]);
 const response=await excel(date);assert.equal(response.status,200,JSON.stringify(response.body));
 const payload=response.body.data,gc=payload.processes.GC;
 const reports=gc.reports.filter(r=>approvedIds.map(Number).includes(Number(r.id)));
 assert.equal(reports.length,2);assert.deepEqual(reports.map(r=>Number(r.gcWorkerGroup?.deduction)).sort((a,b)=>a-b),[0.5,1]);assert.equal(reports.reduce((n,r)=>n+r.machineAccounting.grossHours,0),8);
 const events=gc.physicalMachineEvents.filter(e=>Number(e.id)===eventId);assert.equal(events.length,1);
 assert.equal(events[0].physical_deduction_hours===null?null:Number(events[0].physical_deduction_hours),physicalDeduction);
 const dashboard=await h.request('GET', '/api/dashboard/summary?from='+date+'&to='+date+'&process_id=1',{token:state['gc-admin']});
 assert.equal(dashboard.status,200,JSON.stringify(dashboard.body));
 const {machine_performance:machine,worker_summary:workers}=dashboard.body.data;
 assert.equal(machine.gross_machine_hours,8);assert.equal(machine.physical_deduction_hours,physicalDeduction);assert.equal(machine.net_machine_hours,physicalDeduction===null?null:8);
 if(physicalDeduction===0)assert.equal(machine.maximum_output,800);
 for(const [worker,net,plan] of [[state.worker,2.5,250],[state.historicalWorker,3,150]]){const row=workers.find(r=>Number(r.worker_id)===worker.workerId);assert.ok(row);assert.equal(row.worker_hours,net);assert.equal(row.planned_output,plan);}
 const {buildProcessWorkbookLocal}=require('../../../desktop/electron/monthlyWorkbookLocal.cjs');
 const ExcelJS=require(require.resolve('exceljs',{paths:[require('node:path').resolve(__dirname,'../../../desktop')]}));
 const built=await buildProcessWorkbookLocal({date,payload,processCode:'GC'});
 const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(built.buffer);
 const sheet=workbook.getWorksheet('_KTC_MACHINE_EVENTS');
 const rows=[];for(let i=2;i<=sheet.rowCount;i++)if(Number(sheet.getCell(i,1).value)===eventId)rows.push(i);
 assert.equal(rows.length,1);assert.equal(sheet.getCell(rows[0],11).value,8);assert.equal(sheet.getCell(rows[0],15).value,physicalDeduction);
 const snapshot=workbook.getWorksheet('_KTC_SYNC');
 assert.ok(snapshot);
 const mapping=new Map(JSON.parse(String(snapshot.getCell('A1').value)).columns.map(c=>[c.key,c.index]));
 const visible=workbook.getWorksheet('Gia công');
 const workerRows=[];
 for(let i=5;i<=visible.rowCount;i++){const id=Number(visible.getCell(i,mapping.get('id')).value);if(approvedIds.map(Number).includes(id))workerRows.push(i);}
 assert.equal(workerRows.length,2);
 assert.deepEqual(workerRows.map(i=>Number(visible.getCell(i,mapping.get('deductionTime')).value)).sort((a,b)=>a-b),[0.5,1]);
 console.log('TASK17_SHARED_GC_HTTP_DB_XLSX_PASS',physicalDeduction);
 }
});

test('Task17 historical snapshot survives current standard change through link approval edit restore',opts,async()=>{
 const date=h.vnDate(-11),ids=[];
 for(const [token,key] of [[state.workerToken,'a'],[state.secondWorkerToken,'b']]){
  const submitted=await h.submitReport(token,{...reportBody('task17-standard-change-'+key,['SYNTH-X']),work_date:date});
  assert.equal(submitted.status,201,JSON.stringify(submitted.body));ids.push(submitted.body.id);
 }
 const [lines]=await state.db.query('SELECT * FROM production_temp_machine_lines WHERE temp_report_id IN (?,?) ORDER BY id',ids);
 assert.equal(lines.length,2);
 const created=await postEvent({...eventBody(lines[0]),work_date:date});
 assert.equal(created.status,201,JSON.stringify(created.body));
 const eventId=Number(created.body.data.id);
 const snapshot=async()=>{const [[r]]=await state.db.query('SELECT standard_output,standard_version_id,machine_standard_id,standard_source,exclude_kqd_from_tt_snapshot,maximum_output FROM machine_production_events WHERE id=?',[eventId]);return r;};
 const original=await snapshot();assert.equal(Number(original.standard_output),100);assert.equal(Number(original.exclude_kqd_from_tt_snapshot),0);
 const [[old]]=await state.db.query("SELECT id,effective_to,status FROM product_standard_versions WHERE process_id=1 AND product_code='SYNTH-X' AND version_no=1");
 let nextId;
 try{
  await state.db.query("UPDATE product_standards SET standard_output=200 WHERE process_id=1 AND product_code='SYNTH-X'");
  await state.db.query('UPDATE product_standard_versions SET effective_to=? WHERE id=?',[h.vnDate(-1),old.id]);
  const [next]=await state.db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,effective_to,status) VALUES (1,'SYNTH-X',200,1,2,?,NULL,'active')",[h.vnDate(0)]);nextId=next.insertId;
  const [[current]]=await state.db.query('SELECT standard_output,exclude_kqd_from_tt FROM product_standard_versions WHERE id=?',[nextId]);assert.deepEqual([Number(current.standard_output),Number(current.exclude_kqd_from_tt)],[200,1]);
  const linked=await h.request('POST',eventsUrl+'/'+eventId+'/link-participants',{token:state['gc-manager'],body:{temp_machine_line_ids:[lines[1].id]}});
  assert.equal(linked.status,200,JSON.stringify(linked.body));assert.deepEqual(await snapshot(),original);
  const approvedEvent=await h.request('POST',eventsUrl+'/'+eventId+'/approve',{token:state['gc-manager']});
  assert.equal(approvedEvent.status,200,JSON.stringify(approvedEvent.body));assert.deepEqual(await snapshot(),original);
  const approved=await approveReports(ids);assert.equal(approved.status,200,JSON.stringify(approved.body));assert.deepEqual(await snapshot(),original);
  const url='/api/production/'+approved.body.data.approved_ids[0];
  const read=async()=>{const r=await h.request('GET',url,{token:state['gc-manager']});assert.equal(r.status,200,JSON.stringify(r.body));return r.body.data;};
  const before=await read();
  const edited=await h.request('PUT',url,{token:state['gc-manager'],body:{note:'Task17 current standard changed',reason:'Synthetic historical snapshot',expected_updated_at:before.updated_at}});
  assert.equal(edited.status,200,JSON.stringify(edited.body));assert.deepEqual(await snapshot(),original);
  const [versions]=await state.db.query("SELECT version_no FROM report_versions WHERE report_type='approved' AND report_id=? ORDER BY version_no",[approved.body.data.approved_ids[0]]);
  assert.ok(versions.length);
  const restored=await h.request('POST',url+'/versions/'+versions[0].version_no+'/restore',{token:state['gc-manager'],body:{reason:'Synthetic historical restore',expected_updated_at:(await read()).updated_at}});
  assert.equal(restored.status,200,JSON.stringify(restored.body));assert.deepEqual(await snapshot(),original);
 }finally{
  if(nextId)await state.db.query('DELETE FROM product_standard_versions WHERE id=?',[nextId]);
  await state.db.query('UPDATE product_standard_versions SET effective_to=?,status=? WHERE id=?',[old.effective_to,old.status,old.id]);
  await state.db.query("UPDATE product_standards SET standard_output=100 WHERE process_id=1 AND product_code='SYNTH-X'");
 }
});
test('Task17 distinct machine lines supply their own exclusion snapshots to physical events',opts,async()=>{
 const date=h.vnDate(-12);
 // A second explicitly configured shared machine; do not alter the normal ML6 fixture.
 await state.db.query("INSERT INTO machines (id,process_id,machine_code,machine_name,gc_work_type,is_automatic,max_workers_per_machine,output_basis) VALUES (11,1,'11','Synthetic shared 11','LONG',1,2,'MACHINE')");
 const body={...reportBody('task17-distinct-machine-snapshots',['SYNTH-X','SYNTH-Y']),work_date:date};
 Object.assign(body.machine_lines[1],{machine_id:11,machine_code:'11'});
 const submitted=await h.submitReport(state.workerToken,body);assert.equal(submitted.status,201,JSON.stringify(submitted.body));
 const [lines]=await state.db.query('SELECT ml.* FROM production_temp_machine_lines ml JOIN production_reports_temp r ON r.id=ml.temp_report_id WHERE r.worker_id=? AND r.work_date=? ORDER BY ml.machine_id',[state.worker.workerId,date]);
 assert.equal(lines.length,2);assert.deepEqual(lines.map(l=>Number(l.machine_id)),[5,11]);
 await state.db.query('UPDATE production_temp_machine_lines SET exclude_kqd_from_tt=0 WHERE id=?',[lines[0].id]);
 await state.db.query('UPDATE production_temp_machine_lines SET exclude_kqd_from_tt=1 WHERE id=?',[lines[1].id]);
 const eventIds=[];
 for(const [i,line] of lines.entries()){
  const created=await postEvent({...eventBody(line),work_date:date,machine_id:Number(line.machine_id),machine_code:line.machine_code});
  assert.equal(created.status,201,JSON.stringify(created.body));
  const id=Number(created.body.data.id);eventIds.push(id);
  const [[event]]=await state.db.query('SELECT machine_id,exclude_kqd_from_tt_snapshot FROM machine_production_events WHERE id=?',[id]);
  assert.deepEqual([Number(event.machine_id),Number(event.exclude_kqd_from_tt_snapshot)],[Number(line.machine_id),i]);
  const approved=await h.request('POST',eventsUrl+'/'+id+'/approve',{token:state['gc-manager']});assert.equal(approved.status,200,JSON.stringify(approved.body));
 }
 assert.notEqual(eventIds[0],eventIds[1]);
 const [events]=await state.db.query('SELECT machine_id,exclude_kqd_from_tt_snapshot FROM machine_production_events WHERE id IN (?,?) ORDER BY machine_id',eventIds);
 assert.deepEqual(events.map(e=>[Number(e.machine_id),Number(e.exclude_kqd_from_tt_snapshot)]),[[5,0],[11,1]]);
});
