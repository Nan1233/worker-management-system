'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./harness');
const { validateTarget, verifyIdentity } = require('./disposableGuard.cjs');

const s = {};
const cases = [
  { code: 'CAN', pid: 8, worker: '9811', ok: 12.35, edited: 13.25 },
  { code: 'EP', pid: 7, worker: '9812', ok: 190, edited: 191 }
];
const opts = { skip: h.skipReason };

test.before(async () => {
  if (!h.enabled) return;
  const target = validateTarget(process.env);
  assert.equal(target.host, '127.0.0.1');
  assert.equal(process.env.NODE_ENV, 'test');
  process.env.KTC_TEST_CAN_PARTICIPATION = '1';
  process.env.KTC_TEST_EP_PARTICIPATION = '1';
  ({ db: s.db } = await h.start());
  await verifyIdentity(s.db, target.database);
  // start() opens the HTTP listener before asynchronous application readiness.
  // Wait for the real readiness endpoint before authenticating fixture users.
  const deadline = Date.now() + 30000;
  let ready;
  do {
    ready = await h.request('GET', '/api/health/ready');
    if (ready.status === 200) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  assert.equal(ready.status, 200, JSON.stringify(ready.body));
  const manager = await h.createUser(s.db, { username: 'clock-manager', role: 'manager', processCodes: ['CAN','EP'] });
  const managerLogin = await h.loginManagement(manager.username, manager.password);
  assert.equal(managerLogin.status, 200, JSON.stringify(managerLogin.body));
  s.manager = managerLogin.token;
  assert.ok(s.manager);
  for (const c of cases) {
    c.product = 'CLOCK-' + c.code;
    c.machine = 'CLOCK-M-' + c.code;
    const [m] = await s.db.query("INSERT INTO machines (process_id,machine_code,machine_name,is_automatic,max_workers_per_machine,output_basis,status) VALUES (?,?,?,0,1,'PRODUCT','active')", [c.pid,c.machine,c.machine]);
    c.machineId = m.insertId;
    await s.db.query("INSERT INTO product_standards (process_id,work_type,product_code,standard_output,status) VALUES (?,?,?,100,'active')", [c.pid,c.code,c.product]);
    await s.db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,status) VALUES (?,?,100,0,1,?,'active')", [c.pid,c.product,h.vnDate(-30)]);
    await h.createUser(s.db,{username:c.worker,workerCode:c.worker,role:'worker',processCodes:[c.code]});
    c.token = (await h.loginWorker(c.worker)).token;
    assert.ok(c.token);
  }
});
test.after(async () => { if (h.enabled) await h.stop(); });

const nums = (row, keys) => keys.map(k => { assert.notEqual(row[k], null, k); assert.notEqual(row[k], undefined, k); return Number(row[k]); });
async function persisted(tempId) {
  const [parents] = await s.db.query('SELECT * FROM production_reports_temp WHERE id=?',[tempId]);
  const [lines] = await s.db.query('SELECT *, CAST(participation_start_at AS CHAR) AS clock_start, CAST(participation_end_at AS CHAR) AS clock_end FROM production_temp_machine_lines WHERE temp_report_id=?',[tempId]);
  assert.equal(parents.length,1);
  assert.equal(lines.length,1);
  return {parent:parents[0],line:lines[0]};
}
function check(r,c,ok,clocks) {
  assert.equal(r.parent.status,'pending');
  assert.deepEqual(nums(r.parent,['total_time','actual_time','deduction_time','tt_ok','tt_ng','actual_output']),[2,2,0,ok,0,ok]);
  assert.deepEqual(nums(r.line,['machine_time_hours','deduction_time_hours','ok_quantity','ng_quantity','counted_output']),[2,0,ok,0,ok]);
  assert.equal(Number(r.line.machine_id),c.machineId);
  assert.equal(r.line.product_code,c.product);
  assert.deepEqual([r.line.clock_start,r.line.clock_end],clocks);
}
for (const c of cases) {
  for (const historical of [true,false]) {
    test(c.code+' pending quantity edit preserves '+(historical?'overnight millisecond history':'NULL clocks')+' after commit',opts,async()=>{
      const date=h.vnDate(historical?-3:-5);
      const nextDate=h.vnDate(-2);
      const clocks=historical?[date+' 23:00:00.123',nextDate+' 01:00:00.123']:[null,null];
      const line={machine_id:c.machineId,machine_code:c.machine,product_code:c.product,machine_time_hours:2,actual_time_hours:2,deduction_time_hours:0,standard_output:100,ok_quantity:c.ok,ng_quantity:0,defects:[],deductions:[]};
      const body={process_id:c.pid,work_date:date,shift:'A',operation_mode:'MACHINE',machine_no:c.machine,product_name:c.product,total_time:2,actual_time:2,deduction_time:0,standard_output:100,tt_ok:0,tt_ng:0,actual_output:0,defects:[],deductions:[],machine_lines:[line],client_request_id:'clock-'+c.code+'-'+historical};
      const created=await h.submitReport(c.token,body);
      assert.equal(created.status,201,JSON.stringify(created.body));
      const id=Number(created.body.id);
      assert.ok(id>0);
      check(await persisted(id),c,c.ok,[null,null]);
      // Model pre-existing history explicitly, not an HTTP clock submission.
      // The fixture is isolated and the following edit is a real HTTP transaction.
      if(historical) {
        const [result]=await s.db.query('UPDATE production_temp_machine_lines SET participation_start_at=?,participation_end_at=? WHERE temp_report_id=?',[...clocks,id]);
        assert.equal(result.affectedRows,1);
      }
      check(await persisted(id),c,c.ok,clocks);
      const detail=await h.request('GET','/api/production-temp/'+id,{token:c.token});
      assert.equal(detail.status,200,JSON.stringify(detail.body));
      assert.ok(detail.body.data.updated_at);
      const edit=await h.request('PUT','/api/production-temp/'+id,{token:c.token,body:{...body,tt_ok:c.edited,actual_output:c.edited,machine_lines:[{...line,ok_quantity:c.edited}],expected_updated_at:detail.body.data.updated_at}});
      assert.equal(edit.status,200,JSON.stringify(edit.body));
      check(await persisted(id),c,c.edited,clocks);
    });
  }
}

async function approvedPersisted(tempId) {
  const [parents] = await s.db.query('SELECT * FROM production_reports WHERE source_temp_id=?',[tempId]);
  assert.equal(parents.length,1);
  const [lines] = await s.db.query('SELECT *, CAST(participation_start_at AS CHAR) AS clock_start, CAST(participation_end_at AS CHAR) AS clock_end FROM production_report_machine_lines WHERE report_id=?',[parents[0].id]);
  assert.equal(lines.length,1);
  return {parent:parents[0],line:lines[0]};
}
function checkApproved(r,c,ok,clocks) {
  assert.equal(r.parent.status,'approved');
  assert.deepEqual(nums(r.parent,['total_time','actual_time','deduction_time','tt_ok','tt_ng','actual_output']),[2,2,0,ok,0,ok]);
  assert.deepEqual(nums(r.line,['machine_time_hours','deduction_time_hours','ok_quantity','ng_quantity','counted_output']),[2,0,ok,0,ok]);
  assert.equal(Number(r.line.machine_id),c.machineId);
  assert.equal(r.line.product_code,c.product);
  assert.deepEqual([r.line.clock_start,r.line.clock_end],clocks);
}
for (const c of cases) {
  test(c.code+(c.code==='EP'?' approved quantity edit is rejected and preserves historical timestamps':' approved quantity edit preserves historical timestamps'),opts,async()=>{
    const date=h.vnDate(-7);
    const clocks=[date+' 23:00:00.123',h.vnDate(-6)+' 01:00:00.123'];
    const line={machine_id:c.machineId,machine_code:c.machine,product_code:c.product,machine_time_hours:2,actual_time_hours:2,deduction_time_hours:0,standard_output:100,ok_quantity:c.ok,ng_quantity:0,defects:[],deductions:[]};
    const body={process_id:c.pid,work_date:date,shift:'A',operation_mode:'MACHINE',machine_no:c.machine,product_name:c.product,total_time:2,actual_time:2,deduction_time:0,standard_output:100,tt_ok:0,tt_ng:0,actual_output:0,defects:[],deductions:[],machine_lines:[line],client_request_id:'clock-approved-'+c.code};
    const created=await h.submitReport(c.token,body);
    assert.equal(created.status,201,JSON.stringify(created.body));
    const id=Number(created.body.id);
    assert.ok(id>0);
    check(await persisted(id),c,c.ok,[null,null]);
    const [seed]=await s.db.query('UPDATE production_temp_machine_lines SET participation_start_at=?,participation_end_at=? WHERE temp_report_id=?',[...clocks,id]);
    assert.equal(seed.affectedRows,1);
    check(await persisted(id),c,c.ok,clocks);
    const approval=await h.request('POST','/api/production-temp/approve-selected',{token:s.manager,body:{ids:[id]}});
    assert.equal(approval.status,200,JSON.stringify(approval.body));
    const before=await approvedPersisted(id);
    checkApproved(before,c,c.ok,clocks);
    const approvedId=Number(before.parent.id);
    assert.ok(approvedId>0);
    const detail=await h.request('GET','/api/production/'+approvedId,{token:s.manager});
    assert.equal(detail.status,200,JSON.stringify(detail.body));
    assert.ok(detail.body.data.updated_at);
    async function epSnapshot() {
      const state=await approvedPersisted(id);
      const queries=[
        ['SELECT * FROM production_report_deductions WHERE report_id=? ORDER BY id',approvedId],
        ['SELECT * FROM production_report_defects WHERE report_id=? ORDER BY id',approvedId],
        ['SELECT * FROM production_report_machine_defects WHERE machine_line_id=? ORDER BY id',state.line.id],
        ["SELECT * FROM report_versions WHERE report_type='approved' AND report_id=? ORDER BY version_no",approvedId],
        ["SELECT * FROM report_edit_logs WHERE report_type='approved' AND report_id=? ORDER BY id",approvedId]
      ];
      return {state,children:await Promise.all(queries.map(async ([sql,key])=>(await s.db.query(sql,[key]))[0]))};
    }
    const epBefore=c.code==='EP'?await epSnapshot():null;
    const edit=await h.request('PUT','/api/production/'+approvedId,{token:s.manager,body:c.code==='CAN'?{machine_lines:[{id:Number(before.line.id),ok_quantity:c.edited,ng_quantity:0,actual_quantity:c.edited,defects:[]}],reason:'Timestamp regression quantity edit',expected_updated_at:detail.body.data.updated_at}:{...body,tt_ok:c.edited,actual_output:c.edited,machine_lines:[{...line,ok_quantity:c.edited}],reason:'Timestamp regression quantity edit',expected_updated_at:detail.body.data.updated_at}});
    if(c.code==='EP') {
      assert.equal(edit.status,422,JSON.stringify(edit.body));
      assert.equal(edit.body.code ?? edit.body.error?.code ?? edit.body.error_code,'MACHINE_LINES_EDIT_NOT_SUPPORTED',JSON.stringify(edit.body));
      assert.deepEqual(await epSnapshot(),epBefore,'Rejected EP edit must preserve persisted report, line identity, deductions, defects, versions and edit logs');
      const after=await approvedPersisted(id);
      checkApproved(after,c,c.ok,clocks);
      const readback=await h.request('GET','/api/production/'+approvedId,{token:s.manager});
      assert.equal(readback.status,200,JSON.stringify(readback.body));
      assert.equal(readback.body.data.updated_at,detail.body.data.updated_at);
      console.log('EP_APPROVED_QUANTITY_REJECTED_PERSISTED',JSON.stringify({id:approvedId,lineId:after.line.id,ok:after.parent.tt_ok,clocks:[after.line.clock_start,after.line.clock_end]}));
      return;
    }
    assert.equal(edit.status,200,JSON.stringify(edit.body));
    const after=await approvedPersisted(id);
    assert.equal(Number(after.parent.id),approvedId);
    checkApproved(after,c,c.edited,clocks);
  });
}


test(
  'CAN pending quantity edit preserves non-zero deduction and historical timestamps after commit',
  opts,
  async () => {
    const c = cases.find(item => item.code === 'CAN');
    assert.ok(c, 'CAN fixture must exist');

    const [masters] = await s.db.query(
      "SELECT id, deduction_code, deduction_name FROM deduction_types WHERE process_id=? AND status='active' ORDER BY sort_order,id LIMIT 1",
      [c.pid]
    );
    assert.equal(masters.length, 1, 'Disposable CAN deduction master must exist');
    const deduction = {
      deduction_type_id: Number(masters[0].id),
      deduction_code: masters[0].deduction_code,
      deduction_name: masters[0].deduction_name,
      hours: 0.5
    };

    const date = h.vnDate(-11);
    const clocks = [date + ' 23:00:00.123', h.vnDate(-10) + ' 01:00:00.123'];
    const grossHours = 2;
    const workerDeductionHours = 0.5;
    const workerActualHours = 1.5;
    const machineDeductionHours = 0.5;
    const machineActualHours = 1.5;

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
      client_request_id: 'clock-can-nonzero-deduction'
    };

    async function assertPersisted(expectedOk) {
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
      assert.deepEqual([report.line.clock_start, report.line.clock_end], clocks);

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
      return report;
    }

    const created = await h.submitReport(c.token, body);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = Number(created.body.id);
    assert.ok(id > 0);

    // Seed only the historical clock columns in the disposable database;
    // the report itself is created and edited through the real HTTP API.
    const [seed] = await s.db.query(
      'UPDATE production_temp_machine_lines SET participation_start_at=?,participation_end_at=? WHERE temp_report_id=?',
      [...clocks, id]
    );
    assert.equal(seed.affectedRows, 1);
    await assertPersisted(c.ok);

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
    await assertPersisted(c.edited);
  }
);

for (const c of cases) {
  test(c.code+' pending changed machine identity does not inherit historical timestamps',opts,async()=>{
    const date=h.vnDate(-9);
    const clocks=[date+' 23:00:00.123',h.vnDate(-8)+' 01:00:00.123'];
    const replacement=c.machine+'-NEW';
    const [m]=await s.db.query("INSERT INTO machines (process_id,machine_code,machine_name,is_automatic,max_workers_per_machine,output_basis,status) VALUES (?,?,?,0,1,'PRODUCT','active')",[c.pid,replacement,replacement]);
    const line={machine_id:c.machineId,machine_code:c.machine,product_code:c.product,machine_time_hours:2,actual_time_hours:2,deduction_time_hours:0,standard_output:100,ok_quantity:c.ok,ng_quantity:0,defects:[],deductions:[]};
    const body={process_id:c.pid,work_date:date,shift:'A',operation_mode:'MACHINE',machine_no:c.machine,product_name:c.product,total_time:2,actual_time:2,deduction_time:0,standard_output:100,tt_ok:0,tt_ng:0,actual_output:0,defects:[],deductions:[],machine_lines:[line],client_request_id:'clock-identity-'+c.code};
    const created=await h.submitReport(c.token,body);
    assert.equal(created.status,201,JSON.stringify(created.body));
    const id=Number(created.body.id);
    assert.ok(id>0);
    check(await persisted(id),c,c.ok,[null,null]);
    const [seed]=await s.db.query('UPDATE production_temp_machine_lines SET participation_start_at=?,participation_end_at=? WHERE temp_report_id=?',[...clocks,id]);
    assert.equal(seed.affectedRows,1);
    check(await persisted(id),c,c.ok,clocks);
    const detail=await h.request('GET','/api/production-temp/'+id,{token:c.token});
    assert.equal(detail.status,200,JSON.stringify(detail.body));
    assert.ok(detail.body.data.updated_at);
    const edit=await h.request('PUT','/api/production-temp/'+id,{token:c.token,body:{...body,machine_no:replacement,machine_lines:[{...line,machine_id:m.insertId,machine_code:replacement}],expected_updated_at:detail.body.data.updated_at}});
    assert.equal(edit.status,200,JSON.stringify(edit.body));
    check(await persisted(id),{...c,machineId:m.insertId},c.ok,[null,null]);
  });
}
