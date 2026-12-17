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
  test(c.code+' approved quantity edit preserves historical timestamps',opts,async()=>{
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
    const edit=await h.request('PUT','/api/production/'+approvedId,{token:s.manager,body:c.code==='CAN'?{machine_lines:[{id:Number(before.line.id),ok_quantity:c.edited,ng_quantity:0,actual_quantity:c.edited,defects:[]}],reason:'Timestamp regression quantity edit',expected_updated_at:detail.body.data.updated_at}:{...body,tt_ok:c.edited,actual_output:c.edited,machine_lines:[{...line,ok_quantity:c.edited}],reason:'Timestamp regression quantity edit',expected_updated_at:detail.body.data.updated_at}});
    assert.equal(edit.status,200,JSON.stringify(edit.body));
    const after=await approvedPersisted(id);
    assert.equal(Number(after.parent.id),approvedId);
    checkApproved(after,c,c.edited,clocks);
  });
}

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
