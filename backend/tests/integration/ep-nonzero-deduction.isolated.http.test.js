'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./harness');
const { validateTarget, verifyIdentity } = require('./disposableGuard.cjs');

const s = {};
const c = { code: 'EP', pid: 7, worker: '9812', ok: 190, edited: 191 };
const opts = { skip: h.skipReason };
const nums = (row, keys) => keys.map(k => { assert.notEqual(row[k], null, k); assert.notEqual(row[k], undefined, k); return Number(row[k]); });
async function persisted(tempId) {
  const [parents] = await s.db.query('SELECT * FROM production_reports_temp WHERE id=?',[tempId]);
  const [lines] = await s.db.query('SELECT *, CAST(participation_start_at AS CHAR) AS clock_start, CAST(participation_end_at AS CHAR) AS clock_end FROM production_temp_machine_lines WHERE temp_report_id=?',[tempId]);
  assert.equal(parents.length,1);
  assert.equal(lines.length,1);
  return {parent:parents[0],line:lines[0]};
}

test.before(async () => {
  if (!h.enabled) return;
  const target = validateTarget(process.env);
  assert.equal(target.host, '127.0.0.1');
  assert.equal(process.env.NODE_ENV, 'test');
  process.env.KTC_TEST_EP_PARTICIPATION = '1';
  ({ db: s.db } = await h.start());
  await verifyIdentity(s.db, target.database);
  const deadline = Date.now() + 30000;
  let ready;
  do {
    ready = await h.request('GET', '/api/health/ready');
    if (ready.status === 200) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  assert.equal(ready.status, 200, JSON.stringify(ready.body));
  c.product = 'CLOCK-EP-ISOLATED';
  c.machine = 'CLOCK-M-EP-ISOLATED';
  const [processRows] = await s.db.query("SELECT id FROM processes WHERE process_code='EP' LIMIT 1");
  assert.equal(processRows.length, 1);
  assert.equal(Number(processRows[0].id), c.pid);
  const [machine] = await s.db.query("INSERT INTO machines (process_id,machine_code,machine_name,is_automatic,max_workers_per_machine,output_basis,status) VALUES (?,?,?,0,1,'PRODUCT','active')", [c.pid,c.machine,c.machine]);
  c.machineId = machine.insertId;
  await s.db.query("INSERT INTO product_standards (process_id,work_type,product_code,standard_output,status) VALUES (?,?,?,100,'active')", [c.pid,'EP',c.product]);
  await s.db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,status) VALUES (?,?,100,0,1,?,'active')", [c.pid,c.product,h.vnDate(-30)]);
  await h.createUser(s.db,{username:c.worker,workerCode:c.worker,role:'worker',processCodes:['EP']});
  const login = await h.loginWorker(c.worker);
  assert.equal(login.status,200,JSON.stringify(login.body));
  c.token = login.token;
  assert.ok(c.token);
});
test.after(async () => { if (h.enabled) await h.stop(); });

for (const historical of [true,false]) test(
  'EP pending quantity edit preserves non-zero deduction and '+(historical?'historical timestamps':'NULL timestamps')+' after commit',
  opts,
  async () => {
    assert.equal(c.code, 'EP', 'EP fixture must exist');

    const [masters] = await s.db.query(
      "SELECT id, deduction_code, deduction_name FROM deduction_types WHERE process_id=? AND status='active' ORDER BY sort_order,id LIMIT 1",
      [c.pid]
    );
    assert.equal(masters.length, 1, 'Disposable EP deduction master must exist');
    const deduction = {
      deduction_type_id: Number(masters[0].id),
      deduction_code: masters[0].deduction_code,
      deduction_name: masters[0].deduction_name,
      hours: 0.5
    };

    const date = h.vnDate(historical?-11:-13);
    const clocks = historical?[date + ' 23:00:00.123', h.vnDate(-10) + ' 01:00:00.123']:[null,null];
    const grossHours = 2;
    const workerDeductionHours = 0.5;
    const workerActualHours = 1.5;
    const machineDeductionHours = 0.25;
    const machineActualHours = 1.75;

    const line = {
      machine_id: c.machineId,
      machine_code: c.machine,
      product_code: c.product,
      machine_time_hours: grossHours,
      actual_time_hours: machineActualHours,
      deduction_time_hours: machineDeductionHours,
      standard_output: 100,
      ok_quantity: c.ok,
      ng_quantity: 0,
      defects: [],
      deductions: [{ ...deduction, hours: machineDeductionHours }]
    };
    const body = {
      process_id: c.pid,
      work_date: date,
      shift: 'A',
      operation_mode: 'MACHINE',
      machine_no: c.machine,
      product_name: c.product,
      total_time: grossHours,
      actual_time: workerActualHours,
      deduction_time: workerDeductionHours,
      standard_output: 100,
      tt_ok: c.ok,
      tt_ng: 0,
      actual_output: c.ok,
      defects: [],
      deductions: [{ ...deduction, hours: workerDeductionHours }],
      machine_lines: [line],
      client_request_id: 'clock-ep-nonzero-deduction-'+historical
    };

    async function assertPersisted(expectedOk, expectedClocks) {
      const report = await persisted(id);
      assert.equal(report.parent.status, 'pending');
      assert.deepEqual(
        nums(report.parent, ['total_time', 'actual_time', 'deduction_time', 'tt_ok', 'tt_ng', 'actual_output']),
        [grossHours, workerActualHours, workerDeductionHours, expectedOk, 0, expectedOk]
      );
      assert.equal(Number(report.line.machine_time_hours), grossHours);
      assert.equal(Number(report.line.deduction_time_hours), machineDeductionHours);
      assert.equal(Number(report.line.ok_quantity), expectedOk);
      assert.equal(Number(report.line.ng_quantity), 0);
      assert.equal(Number(report.line.counted_output), expectedOk);
      assert.equal(Number(report.line.machine_id), c.machineId);
      assert.equal(report.line.machine_code, c.machine);
      assert.equal(report.line.product_code, c.product);
      assert.deepEqual([report.line.clock_start, report.line.clock_end], expectedClocks);

      const lineDeductions = typeof report.line.deductions_json === 'string'
        ? JSON.parse(report.line.deductions_json)
        : report.line.deductions_json;
      assert.equal(lineDeductions.length, 1, 'Machine deduction must persist exactly once');
      assert.equal(Number(lineDeductions[0].deduction_type_id), deduction.deduction_type_id);
      assert.equal(Number(lineDeductions[0].hours), machineDeductionHours);

      const [workerDeductions] = await s.db.query(
        'SELECT deduction_type_id,hours FROM production_temp_deductions WHERE temp_report_id=? ORDER BY id',
        [id]
      );
      assert.equal(workerDeductions.length, 1, 'Worker deduction must persist exactly once');
      assert.equal(Number(workerDeductions[0].deduction_type_id), deduction.deduction_type_id);
      assert.equal(Number(workerDeductions[0].hours), workerDeductionHours);

      assert.equal(
        Number(report.parent.total_time) - Number(report.parent.deduction_time),
        Number(report.parent.actual_time),
        'Worker gross hours must equal actual hours plus worker deduction'
      );
      assert.equal(
        Number(report.line.machine_time_hours) - Number(report.line.deduction_time_hours),
        machineActualHours,
        'Machine gross hours must equal productive hours plus machine deduction'
      );
      console.log('EP_PERSISTED', JSON.stringify({id, workerId:report.parent.worker_id, processId:report.parent.process_id, machineId:report.line.machine_id, product:report.line.product_code, workerHours:report.parent.actual_time, workerDeduction:workerDeductions, machineGross:report.line.machine_time_hours, machineDeduction:lineDeductions, ok:report.line.ok_quantity, ng:report.line.ng_quantity, clocks:[report.line.clock_start,report.line.clock_end]}));
      assert.equal(Number(report.parent.process_id), c.pid);
      return report;
    }

    const created = await h.submitReport(c.token, body);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = Number(created.body.id);
    assert.ok(id > 0);

    const initial=await assertPersisted(c.ok, [null, null]);
    assert.ok(Number(initial.parent.worker_id)>0);
    // Seed only the historical clock columns in the disposable database;
    // the report itself is created and edited through the real HTTP API.
    if(historical) {
    const [seed] = await s.db.query(
      'UPDATE production_temp_machine_lines SET participation_start_at=?,participation_end_at=? WHERE temp_report_id=?',
      [...clocks, id]
    );
    assert.equal(seed.affectedRows, 1);
    }
    await assertPersisted(c.ok, clocks);

    const detail = await h.request('GET', '/api/production-temp/' + id, { token: c.token });
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.ok(detail.body.data.updated_at);

    const edit = await h.request('PUT', '/api/production-temp/' + id, {
      token: c.token,
      body: {
        ...body,
        tt_ok: c.edited,
        actual_output: c.edited,
        machine_lines: [{ ...line, ok_quantity: c.edited }],
        expected_updated_at: detail.body.data.updated_at
      }
    });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    const after=await assertPersisted(c.edited, clocks);
    assert.equal(after.parent.id,initial.parent.id);
    assert.equal(after.parent.worker_id,initial.parent.worker_id);
    assert.equal(after.line.machine_id,initial.line.machine_id);
    assert.equal(after.line.product_code,initial.line.product_code);
  }
);
