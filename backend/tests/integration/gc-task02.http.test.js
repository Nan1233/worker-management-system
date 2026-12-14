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
    // Legacy ignored flag has no default in the snapshot DDL.
    await connection.query("ALTER TABLE machine_production_events ALTER COLUMN exclude_kqd_from_tt_snapshot SET DEFAULT 0");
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
    physical_counted_output,physical_total_output,machine_time_hours,maximum_output,standard_output,status,created_by)
    VALUES (1,5,'5','SYNTH-X',?,'A',600,600,600,8,800,100,'approved',?)`,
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
  assert.deepEqual([physical.total_machine_hours, physical.counted_output], [8, 600], JSON.stringify({ physical, machines, workers, historicalDate }));
  assert.deepEqual(machines.map(row => [row.machine_hours, row.counted_output]), [[8, 600]]);
  assert.deepEqual(workers.map(row => [row.worker_hours, row.actual_output]).sort(), [[4, 600], [5, 600]]);

  const payload = await excel(historicalDate);
  assert.equal(payload.status, 200, JSON.stringify(payload.body));
  const gc = payload.body.data.processes.GC;
  const events = gc.physicalMachineEvents.filter(row => Number(row.id) === event.insertId);
  assert.deepEqual(events.map(row => [Number(row.machine_time_hours), Number(row.physical_counted_output)]), [[8, 600]]);
  const reports = gc.reports.filter(row => row.machineLines.some(line => Number(line.machine_event_id) === event.insertId));
  assert.deepEqual(reports.map(row => [row.machineAccounting.grossHours,
    Number(row.machineLines[0].machine_time_hours), Number(row.machineLines[0].counted_output)]).sort(),
  [[8, 4, 600], [8, 5, 600]]);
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
    physical_counted_output,physical_total_output,machine_time_hours,maximum_output,standard_output,status,created_by)
    VALUES (1,5,'5','SYNTH-X',?,'A',150,150,150,2,200,100,'approved',?)`, [date, state.worker.userId]);
  const approved = await approveReports([submitted.body.id]);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const [[line]] = await state.db.query('SELECT machine_event_id FROM production_report_machine_lines WHERE report_id=?',
    [approved.body.data.approved_ids[0]]);
  assert.equal(Number(line.machine_event_id), event.insertId);
});

test('GC pending interval edits and rejected resubmits revalidate locked machine capacity atomically', opts, async () => {
  const editDate = h.vnDate(-5);
  const bodyFor = (requestId, startHour, endHour, date = editDate) => {
    const body = reportBody(requestId, ['SYNTH-X']);
    body.work_date = date;
    body.machine_no = 'ML6';
    body.machine_lines[0].machine_id = 6;
    body.machine_lines[0].machine_code = 'ML6';
    body.machine_lines[0].participation_start_at = `${date} ${String(startHour).padStart(2, '0')}:00:00`;
    body.machine_lines[0].participation_end_at = `${date} ${String(endHour).padStart(2, '0')}:00:00`;
    return body;
  };
  const lineFor = (startHour, endHour, date = editDate) => ({
    machine_id: 6, machine_code: 'ML6', product_code: 'SYNTH-X', machine_time_hours: endHour - startHour,
    participation_start_at: `${date} ${String(startHour).padStart(2, '0')}:00:00`,
    participation_end_at: `${date} ${String(endHour).padStart(2, '0')}:00:00`,
    standard_output: 100, ok_quantity: 150, ng_quantity: 0, defects: [], deductions: []
  });
  const persistedInterval = async (id) => {
    const [[row]] = await state.db.query(`SELECT CAST(ml.participation_start_at AS CHAR) participation_start_at,
        CAST(ml.participation_end_at AS CHAR) participation_end_at,r.status,r.updated_at
      FROM production_temp_machine_lines ml JOIN production_reports_temp r ON r.id=ml.temp_report_id
      WHERE r.id=?`, [id]);
    return row;
  };
  const updatePending = async (id, token, line, version) => h.request('PUT', `/api/production-temp/${id}`, {
    token, body: { expected_updated_at: version, reason: 'Synthetic GC interval lifecycle', machine_lines: [line] }
  });

  // A same-machine time handoff can be edited up to the exact boundary.
  const existing = await h.submitReport(state.workerToken, bodyFor('gc02-interval-edit-existing', 8, 10));
  assert.equal(existing.status, 201, JSON.stringify(existing.body));
  const edited = await h.submitReport(state.secondWorkerToken, bodyFor('gc02-interval-edit-target', 12, 14));
  assert.equal(edited.status, 201, JSON.stringify(edited.body));
  const [[initialVersion]] = await state.db.query('SELECT updated_at FROM production_reports_temp WHERE id=?', [edited.body.id]);
  const validHandoff = await updatePending(edited.body.id, state.secondWorkerToken, lineFor(10, 12), initialVersion.updated_at);
  assert.equal(validHandoff.status, 200, JSON.stringify(validHandoff.body));
  const afterHandoff = await persistedInterval(edited.body.id);
  assert.equal(String(afterHandoff.participation_start_at).slice(11, 19), '10:00:00');
  assert.equal(String(afterHandoff.participation_end_at).slice(11, 19), '12:00:00');

  // Changing only interval fields must run the same locked overlap validation as assignment changes.
  const overlapEdit = await updatePending(edited.body.id, state.secondWorkerToken, lineFor(9, 11), afterHandoff.updated_at);
  assert.equal(overlapEdit.status, 422, JSON.stringify(overlapEdit.body));
  assert.equal(overlapEdit.body.code, 'MACHINE_WORKER_LIMIT_EXCEEDED');
  const afterRejectedEdit = await persistedInterval(edited.body.id);
  assert.equal(String(afterRejectedEdit.participation_start_at).slice(11, 19), '10:00:00');
  assert.equal(String(afterRejectedEdit.participation_end_at).slice(11, 19), '12:00:00');
  const reportApproval = await approveReports([edited.body.id]);
  assert.equal(reportApproval.status, 200, JSON.stringify(reportApproval.body));
  const [[approvedInterval]] = await state.db.query(`SELECT CAST(participation_start_at AS CHAR) participation_start_at,
      CAST(participation_end_at AS CHAR) participation_end_at,machine_event_id
    FROM production_report_machine_lines WHERE report_id=?`, [reportApproval.body.data.approved_ids[0]]);
  assert.equal(String(approvedInterval.participation_start_at).slice(11, 19), '10:00:00');
  assert.equal(String(approvedInterval.participation_end_at).slice(11, 19), '12:00:00');
  assert.equal(approvedInterval.machine_event_id, null);
  const approvedId = reportApproval.body.data.approved_ids[0];
  const [[approvedLineBefore]] = await state.db.query(`SELECT id,machine_event_id,counted_output,ok_quantity,ng_quantity,machine_time_hours
    FROM production_report_machine_lines WHERE report_id=?`, [approvedId]);
  const [[approvedVersion]] = await state.db.query('SELECT updated_at FROM production_reports WHERE id=?', [approvedId]);
  const approvedIntervalEdit = await h.request('PUT', `/api/production/${approvedId}`, {
    token: state['gc-manager'], body: {
      expected_updated_at: approvedVersion.updated_at,
      reason: 'Synthetic valid edit of approved GC participation interval',
      machine_lines: [{ id: approvedLineBefore.id, participation_start_at: `${editDate} 12:00:00`, participation_end_at: `${editDate} 14:00:00` }]
    }
  });
  assert.equal(approvedIntervalEdit.status, 200, JSON.stringify(approvedIntervalEdit.body));
  const [[intervalAfterApprovedEdit]] = await state.db.query(`SELECT CAST(participation_start_at AS CHAR) participation_start_at,
      CAST(participation_end_at AS CHAR) participation_end_at,machine_event_id,counted_output,ok_quantity,ng_quantity,machine_time_hours
    FROM production_report_machine_lines WHERE report_id=?`, [approvedId]);
  assert.equal(String(intervalAfterApprovedEdit.participation_start_at).slice(11, 19), '12:00:00');
  assert.equal(String(intervalAfterApprovedEdit.participation_end_at).slice(11, 19), '14:00:00');
  for (const key of ['machine_event_id','counted_output','ok_quantity','ng_quantity','machine_time_hours']) {
    assert.equal(intervalAfterApprovedEdit[key], approvedLineBefore[key], `${key} must be unchanged by interval edit`);
  }

  // A rejected approved-interval edit must preserve both its interval and the report version.
  const [[afterApprovedVersion]] = await state.db.query('SELECT updated_at FROM production_reports WHERE id=?', [approvedId]);
  const overlapApprovedEdit = await h.request('PUT', `/api/production/${approvedId}`, {
    token: state['gc-manager'], body: {
      expected_updated_at: afterApprovedVersion.updated_at,
      reason: 'Synthetic overlapping approved GC interval',
      machine_lines: [{ id: approvedLineBefore.id, participation_start_at: `${editDate} 09:00:00`, participation_end_at: `${editDate} 11:00:00` }]
    }
  });
  assert.equal(overlapApprovedEdit.status, 422, JSON.stringify(overlapApprovedEdit.body));
  assert.equal(overlapApprovedEdit.body.code, 'MACHINE_WORKER_LIMIT_EXCEEDED');
  const [[afterRejectedApprovedEdit]] = await state.db.query(`SELECT CAST(participation_start_at AS CHAR) participation_start_at,
      CAST(participation_end_at AS CHAR) participation_end_at FROM production_report_machine_lines WHERE id=?`, [approvedLineBefore.id]);
  assert.equal(String(afterRejectedApprovedEdit.participation_start_at).slice(11, 19), '12:00:00');
  assert.equal(String(afterRejectedApprovedEdit.participation_end_at).slice(11, 19), '14:00:00');

  // Parent row locking plus expected_updated_at lets only one concurrent approved edit win.
  const [[raceVersion]] = await state.db.query('SELECT updated_at FROM production_reports WHERE id=?', [approvedId]);
  const concurrentApprovedEdits = await Promise.all([12, 14].map((startHour) => h.request('PUT', `/api/production/${approvedId}`, {
    token: state['gc-manager'], body: {
      expected_updated_at: raceVersion.updated_at,
      reason: 'Synthetic concurrent approved GC interval edit',
      machine_lines: [{ id: approvedLineBefore.id, participation_start_at: `${editDate} ${String(startHour).padStart(2, '0')}:00:00`, participation_end_at: `${editDate} ${String(startHour + 2).padStart(2, '0')}:00:00` }]
    }
  })));
  assert.deepEqual(concurrentApprovedEdits.map((result) => result.status).sort(), [200, 409], JSON.stringify(concurrentApprovedEdits));

  // Preserve an actual historical version, then move the approved interval to
  // a free slot. A restore and a new submission compete for the same old slot.
  const readRestoreState = async () => {
    const [[report]] = await state.db.query('SELECT * FROM production_reports WHERE id=?', [approvedId]);
    const [lines] = await state.db.query('SELECT * FROM production_report_machine_lines WHERE report_id=? ORDER BY id', [approvedId]);
    const [versions] = await state.db.query("SELECT version_no,snapshot_json FROM report_versions WHERE report_type='approved' AND report_id=? ORDER BY version_no", [approvedId]);
    const [audit] = await state.db.query("SELECT id,action FROM activity_logs WHERE entity_type='approved_report' AND entity_id=? ORDER BY id", [String(approvedId)]);
    return {report,lines,versions,audit};
  };
  const beforeMove = await readRestoreState();
  const snapshotObject = value => typeof value === 'string' ? JSON.parse(value) : value;
  const intervalHour = value => {
    if(value instanceof Date)return value.getTime();
    const raw=String(value).replace(' ','T');
    return Date.parse(raw.endsWith('Z')?raw:raw+'Z');
  };
  const targetVersion = beforeMove.versions.find(v => {
    const line = snapshotObject(v.snapshot_json)?.machineLines?.[0]?.line;
    return line && String(line.participation_start_at).includes('12:00:00');
  });
  assert.ok(targetVersion, 'approved edit must create a version containing the participation interval');
  const moveAway = await h.request('PUT', '/api/production/'+approvedId, {
    token:state['gc-manager'],body:{expected_updated_at:beforeMove.report.updated_at,
      reason:'Synthetic free historical restore interval',
      machine_lines:[{id:beforeMove.lines[0].id,participation_start_at:editDate+' 18:00:00',participation_end_at:editDate+' 20:00:00'}]}
  });
  assert.equal(moveAway.status,200,JSON.stringify(moveAway.body));
  const moved = await readRestoreState();
  const restore = version => h.request('POST','/api/production/'+approvedId+'/versions/'+targetVersion.version_no+'/restore',{
    token:state['gc-manager'],body:{expected_updated_at:version,reason:'Synthetic capacity restore race'}
  });
  const restored = await restore(moved.report.updated_at);
  assert.equal(restored.status,200,JSON.stringify(restored.body));
  const afterRestore = await readRestoreState();
  assert.equal(afterRestore.versions.length,moved.versions.length+2);
  assert.equal(afterRestore.audit.length,moved.audit.length+1);
  assert.equal(afterRestore.audit.at(-1).action,'REPORT_RESTORED');
  const targetLine = snapshotObject(targetVersion.snapshot_json).machineLines[0].line;
  assert.equal(intervalHour(afterRestore.lines[0].participation_start_at),intervalHour(targetLine.participation_start_at));
  assert.equal(intervalHour(afterRestore.lines[0].participation_end_at),intervalHour(targetLine.participation_end_at));
  for (const key of ['machine_event_id','counted_output','ok_quantity','ng_quantity','machine_time_hours']) {
    assert.equal(afterRestore.lines[0][key],moved.lines[0][key],key);
  }
  const moveAgain = await h.request('PUT','/api/production/'+approvedId,{
    token:state['gc-manager'],body:{expected_updated_at:afterRestore.report.updated_at,reason:'Synthetic prepare restore contention',
      machine_lines:[{id:afterRestore.lines[0].id,participation_start_at:editDate+' 18:00:00',participation_end_at:editDate+' 20:00:00'}]}
  });
  assert.equal(moveAgain.status,200,JSON.stringify(moveAgain.body));
  const beforeRace = await readRestoreState();
  const [restoreRace,submitRace] = await Promise.all([
    restore(beforeRace.report.updated_at),
    h.submitReport(state.thirdWorkerToken,bodyFor('gc02-restore-submit-race',12,14))
  ]);
  assert.ok(
    (restoreRace.status===200 && submitRace.status===422) ||
    (restoreRace.status===422 && submitRace.status===201),
    JSON.stringify({restoreRace,submitRace})
  );
  const afterRace = await readRestoreState();
  if (restoreRace.status===422) {
    assert.equal(restoreRace.body.code,'MACHINE_WORKER_LIMIT_EXCEEDED');
    assert.deepEqual(afterRace,beforeRace,'failed restore must preserve report, children, versions and audit');
    const rejectedRestore = await restore(afterRace.report.updated_at);
    assert.equal(rejectedRestore.status,422,JSON.stringify(rejectedRestore.body));
    assert.equal(rejectedRestore.body.code,'MACHINE_WORKER_LIMIT_EXCEEDED');
    assert.deepEqual(await readRestoreState(),beforeRace);
  } else {
    assert.equal(submitRace.body.code,'MACHINE_WORKER_LIMIT_EXCEEDED');
    assert.equal(afterRace.versions.length,beforeRace.versions.length+2);
    assert.equal(afterRace.audit.length,beforeRace.audit.length+1);
  }
  const [raceClaims] = await state.db.query(`SELECT worker_id FROM production_reports_temp r
    JOIN production_temp_machine_lines ml ON ml.temp_report_id=r.id
    WHERE r.work_date=? AND r.worker_id=? AND ml.machine_code='ML6' AND r.status='pending'`, [editDate,state.thirdWorker.workerId]);
  assert.equal(raceClaims.length,submitRace.status===201?1:0);
  // Force a rejected restore regardless of which request won the race.
  // Move the approved report away, then guarantee the historical slot is occupied.
  if (restoreRace.status===200) {
    const current = await readRestoreState();
    const away = await h.request('PUT','/api/production/'+approvedId,{
      token:state['gc-manager'],body:{expected_updated_at:current.report.updated_at,reason:'Synthetic deterministic restore rejection',
        machine_lines:[{id:current.lines[0].id,participation_start_at:editDate+' 18:00:00',participation_end_at:editDate+' 20:00:00'}]}
    });
    assert.equal(away.status,200,JSON.stringify(away.body));
    const claim=await h.submitReport(state.thirdWorkerToken,bodyFor('gc02-restore-forced-claim',12,14));
    assert.equal(claim.status,201,JSON.stringify(claim.body));
  }
  const blockedState=await readRestoreState();
  const blockedRestore=await restore(blockedState.report.updated_at);
  assert.equal(blockedRestore.status,422,JSON.stringify(blockedRestore.body));
  assert.equal(blockedRestore.body.code,'MACHINE_WORKER_LIMIT_EXCEEDED');
  assert.deepEqual(await readRestoreState(),blockedState);
  // Concurrent approved interval edit and submit compete for a different free slot.
  assert.notEqual(Number(blockedState.report.worker_id),Number(state.fourthWorker.workerId));
  for (const table of ['production_reports_temp','production_reports']) {
    const [[prior]]=await state.db.query(`SELECT COUNT(*) n FROM ${table} WHERE worker_id=? AND work_date=? AND shift=?`,[state.fourthWorker.workerId,editDate,'A']);
    assert.equal(Number(prior.n),0,'fresh contender must have no existing report in this date/shift');
  }
  const [editRace,editSubmitRace]=await Promise.all([
    h.request('PUT','/api/production/'+approvedId,{token:state['gc-manager'],body:{
      expected_updated_at:blockedState.report.updated_at,reason:'Synthetic approved edit submit race',
      machine_lines:[{id:blockedState.lines[0].id,participation_start_at:editDate+' 16:00:00',participation_end_at:editDate+' 18:00:00'}]}}),
    h.submitReport(state.fourthWorkerToken,bodyFor('gc02-approved-edit-submit-race',16,18))
  ]);
  assert.ok((editRace.status===200&&editSubmitRace.status===422)||(editRace.status===422&&editSubmitRace.status===201),JSON.stringify({editRace,editSubmitRace}));
  const afterEditRace=await readRestoreState();
  const [[editClaim]]=await state.db.query("SELECT COUNT(*) n FROM production_reports_temp WHERE worker_id=? AND work_date=? AND shift='A' AND status='pending'",[state.fourthWorker.workerId,editDate]);
  assert.equal(Number(editClaim.n),editSubmitRace.status===201?1:0);
  if(editRace.status===422){
    assert.equal(editRace.body.code,'MACHINE_WORKER_LIMIT_EXCEEDED');
    assert.deepEqual(afterEditRace,blockedState);
  } else {
    assert.equal(editSubmitRace.body.code,'MACHINE_WORKER_LIMIT_EXCEEDED');
    assert.equal(afterEditRace.audit.length,blockedState.audit.length+1);
    assert.equal(intervalHour(afterEditRace.lines[0].participation_start_at),intervalHour(editDate+'T16:00:00'));
  }


  // The normal machine currently has one worker in the target interval.
  // Temporarily enable capacity two ONLY in this disposable fixture. Restore
  // and reduction contend: either restore wins and reduction is rejected, or
  // reduction wins and restore is rejected with no report mutations.
  assert.notEqual(Number(blockedState.report.worker_id),Number(state.worker.workerId));
  const setCapacity = capacity => h.request('PUT','/api/admin/master/machines/6',{
    token:state['gc-admin'],body:{max_workers_per_machine:capacity}
  });
  const [[masterBefore]]=await state.db.query('SELECT machine_code,max_workers_per_machine FROM machines WHERE id=6');
  assert.equal(masterBefore.machine_code,'ML6');
  assert.equal(Number(masterBefore.max_workers_per_machine),1);
  const enabledShared=await setCapacity(2);
  assert.equal(enabledShared.status,200,JSON.stringify(enabledShared.body));
  const beforeCapacityRace=await readRestoreState();
  // Confirm the intended conflict independently of whichever earlier race won.
  const [targetClaims]=await state.db.query(`SELECT r.worker_id,ml.machine_id,
    CAST(ml.participation_start_at AS CHAR) starts,CAST(ml.participation_end_at AS CHAR) ends
    FROM production_temp_machine_lines ml JOIN production_reports_temp r ON r.id=ml.temp_report_id
    WHERE r.work_date=? AND r.shift='A' AND r.status='pending' AND ml.machine_id=6
      AND ml.participation_start_at<? AND ml.participation_end_at>?`,
    [editDate,editDate+' 14:00:00',editDate+' 12:00:00']);
  assert.equal(targetClaims.length,1,'exactly one existing target interval contender');
  assert.equal(Number(targetClaims[0].worker_id),Number(state.thirdWorker.workerId));
  assert.notEqual(Number(targetClaims[0].worker_id),Number(beforeCapacityRace.report.worker_id));
  assert.equal(Number(targetLine.machine_id),6);
  assert.equal(intervalHour(targetLine.participation_start_at),intervalHour(editDate+'T12:00:00'));
  assert.equal(intervalHour(targetLine.participation_end_at),intervalHour(editDate+'T14:00:00'));
  assert.ok(intervalHour(beforeCapacityRace.lines[0].participation_start_at)>=intervalHour(targetLine.participation_end_at));
  const [physicalBefore]=await state.db.query('SELECT * FROM machine_production_events ORDER BY id');
  const [restoreCapacityRace,reduceRace]=await Promise.all([
    restore(beforeCapacityRace.report.updated_at),setCapacity(1)
  ]);
  assert.ok((restoreCapacityRace.status===200&&reduceRace.status===409)||
    (restoreCapacityRace.status===422&&reduceRace.status===200),JSON.stringify({restoreCapacityRace,reduceRace}));
  const [[finalMachine]]=await state.db.query('SELECT max_workers_per_machine FROM machines WHERE id=6');
  const afterCapacityRace=await readRestoreState();
  if(restoreCapacityRace.status===422){
    assert.equal(restoreCapacityRace.body.code,'MACHINE_WORKER_LIMIT_EXCEEDED');
    assert.equal(Number(finalMachine.max_workers_per_machine),1);
    assert.deepEqual(afterCapacityRace,beforeCapacityRace);
  }else{
    assert.equal(Number(finalMachine.max_workers_per_machine),2);
    assert.equal(reduceRace.body.code,'GC_MACHINE_CAPACITY_REDUCTION_CONFLICT');
    assert.equal(afterCapacityRace.versions.length,beforeCapacityRace.versions.length+2);
    assert.equal(afterCapacityRace.audit.length,beforeCapacityRace.audit.length+1);
    assert.equal(intervalHour(afterCapacityRace.lines[0].participation_start_at),intervalHour(targetLine.participation_start_at));
    assert.equal(intervalHour(afterCapacityRace.lines[0].participation_end_at),intervalHour(targetLine.participation_end_at));
    // Release the restored interval before returning the fixture to capacity one.
    const away=await h.request('PUT','/api/production/'+approvedId,{token:state['gc-manager'],body:{
      expected_updated_at:afterCapacityRace.report.updated_at,reason:'Synthetic restore capacity cleanup',
      machine_lines:[{id:afterCapacityRace.lines[0].id,participation_start_at:editDate+' 20:00:00',participation_end_at:editDate+' 22:00:00'}]}});
    assert.equal(away.status,200,JSON.stringify(away.body));
    const reduced=await setCapacity(1);
    assert.equal(reduced.status,200,JSON.stringify(reduced.body));
  }
  // Explicitly exercise BOTH serial orders with the same competing claim.
  // Capacity-first: reduction succeeds and restore must leave everything intact.
  const capacityFirst=await readRestoreState();
  const [[one]]=await state.db.query('SELECT max_workers_per_machine FROM machines WHERE id=6');
  assert.equal(Number(one.max_workers_per_machine),1);
  const deniedAfterReduction=await restore(capacityFirst.report.updated_at);
  assert.equal(deniedAfterReduction.status,422,JSON.stringify(deniedAfterReduction.body));
  assert.equal(deniedAfterReduction.body.code,'MACHINE_WORKER_LIMIT_EXCEEDED');
  assert.deepEqual(await readRestoreState(),capacityFirst);
  // Restore-first: overlap commits at capacity two; reduction must reject.
  assert.equal((await setCapacity(2)).status,200);
  const restoredFirst=await restore(capacityFirst.report.updated_at);
  assert.equal(restoredFirst.status,200,JSON.stringify(restoredFirst.body));
  const overlappingState=await readRestoreState();
  assert.equal(overlappingState.versions.length,capacityFirst.versions.length+2);
  assert.equal(overlappingState.audit.length,capacityFirst.audit.length+1);
  const deniedReduction=await setCapacity(1);
  assert.equal(deniedReduction.status,409,JSON.stringify(deniedReduction.body));
  assert.equal(deniedReduction.body.code,'GC_MACHINE_CAPACITY_REDUCTION_CONFLICT');
  assert.deepEqual(await readRestoreState(),overlappingState);
  const [[two]]=await state.db.query('SELECT max_workers_per_machine FROM machines WHERE id=6');
  assert.equal(Number(two.max_workers_per_machine),2);
  const releaseOverlap=await h.request('PUT','/api/production/'+approvedId,{token:state['gc-manager'],body:{
    expected_updated_at:overlappingState.report.updated_at,reason:'Synthetic serial order cleanup',
    machine_lines:[{id:overlappingState.lines[0].id,participation_start_at:editDate+' 20:00:00',participation_end_at:editDate+' 22:00:00'}]}});
  assert.equal(releaseOverlap.status,200,JSON.stringify(releaseOverlap.body));
  assert.equal((await setCapacity(1)).status,200);
  const [physicalAfter]=await state.db.query('SELECT * FROM machine_production_events ORDER BY id');
  assert.deepEqual(physicalAfter,physicalBefore,'restore and capacity update never mutate physical events');

  // Two concurrent interval edits contend for the same free handoff window. The
  // machine-capacity lock must serialize the checks so only one claim commits.
  const concurrentDate = h.vnDate(-6);
  const anchor = await h.submitReport(state.workerToken, bodyFor('gc02-interval-race-anchor', 8, 10, concurrentDate));
  const contenderA = await h.submitReport(state.secondWorkerToken, bodyFor('gc02-interval-race-a', 12, 14, concurrentDate));
  const contenderB = await h.submitReport(state.thirdWorkerToken, bodyFor('gc02-interval-race-b', 16, 18, concurrentDate));
  assert.deepEqual([anchor.status, contenderA.status, contenderB.status], [201, 201, 201]);
  const [[versionA]] = await state.db.query('SELECT updated_at FROM production_reports_temp WHERE id=?', [contenderA.body.id]);
  const [[versionB]] = await state.db.query('SELECT updated_at FROM production_reports_temp WHERE id=?', [contenderB.body.id]);
  const concurrentEdits = await Promise.all([
    updatePending(contenderA.body.id, state.secondWorkerToken, lineFor(10, 12, concurrentDate), versionA.updated_at),
    updatePending(contenderB.body.id, state.thirdWorkerToken, lineFor(10, 12, concurrentDate), versionB.updated_at)
  ]);
  assert.deepEqual(concurrentEdits.map(result => result.status).sort(), [200, 422], JSON.stringify(concurrentEdits));
  const [claimedRows] = await state.db.query(`SELECT r.id,CAST(ml.participation_start_at AS CHAR) participation_start_at
    FROM production_temp_machine_lines ml JOIN production_reports_temp r ON r.id=ml.temp_report_id
    WHERE r.id IN (?,?) ORDER BY r.id`, [contenderA.body.id, contenderB.body.id]);
  assert.equal(claimedRows.filter(row => String(row.participation_start_at).slice(11, 19) === '10:00:00').length, 1);

  // Rejection releases the old assignment. If another worker consumes that slot, a same-interval
  // worker edit/resubmit must re-check current capacity rather than trusting its historical check.
  const rejectedDate = h.vnDate(-7);
  const rejected = await h.submitReport(state.workerToken, bodyFor('gc02-rejected-resubmit-capacity', 14, 16, rejectedDate));
  assert.equal(rejected.status, 201, JSON.stringify(rejected.body));
  const rejectResult = await h.request('POST', '/api/production-temp/reject-selected', {
    token: state['gc-manager'], body: { ids: [rejected.body.id], reason: 'Synthetic capacity lifecycle' }
  });
  assert.equal(rejectResult.status, 200, JSON.stringify(rejectResult.body));
  const [[freeCapacityVersion]] = await state.db.query('SELECT updated_at FROM production_reports_temp WHERE id=?', [rejected.body.id]);
  const freeCapacityResubmit = await updatePending(rejected.body.id, state.workerToken, lineFor(14, 16, rejectedDate), freeCapacityVersion.updated_at);
  assert.equal(freeCapacityResubmit.status, 200, JSON.stringify(freeCapacityResubmit.body));
  assert.equal((await persistedInterval(rejected.body.id)).status, 'pending');
  const rejectAgain = await h.request('POST', '/api/production-temp/reject-selected', {
    token: state['gc-manager'], body: { ids: [rejected.body.id], reason: 'Synthetic capacity consumed after resubmit' }
  });
  assert.equal(rejectAgain.status, 200, JSON.stringify(rejectAgain.body));
  const competing = await h.submitReport(state.secondWorkerToken, bodyFor('gc02-claim-after-rejection', 14, 16, rejectedDate));
  assert.equal(competing.status, 201, JSON.stringify(competing.body));
  const [[rejectedVersion]] = await state.db.query('SELECT updated_at FROM production_reports_temp WHERE id=?', [rejected.body.id]);
  const attemptedResubmit = await updatePending(rejected.body.id, state.workerToken, lineFor(14, 16, rejectedDate), rejectedVersion.updated_at);
  assert.equal(attemptedResubmit.status, 422, JSON.stringify(attemptedResubmit.body));
  assert.equal(attemptedResubmit.body.code, 'MACHINE_WORKER_LIMIT_EXCEEDED');
  const stillRejected = await persistedInterval(rejected.body.id);
  assert.equal(stillRejected.status, 'rejected');
  const [[resubmitAudit]] = await state.db.query(`SELECT COUNT(*) count FROM activity_logs
    WHERE action='TEMP_REPORT_RESUBMITTED' AND entity_type='temp_report' AND entity_id=?`, [String(rejected.body.id)]);
  assert.equal(Number(resubmitAudit.count), 1);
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
