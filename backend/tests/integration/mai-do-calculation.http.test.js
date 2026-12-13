'use strict';

// Real HTTP + isolated MySQL integration for the shared Mài/Đo production flow.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./harness');
const {ensureNotificationFixtureSchema}=require('./notificationFixtureSchema');


const opts = { skip: h.skipReason };
const s = {};

// The canonical snapshot already has the interval columns introduced by
// migration 062, so this test's disposable database applies the remaining
// migrations but avoids running that non-idempotent DDL twice.
async function initializeCanonicalDisposableDb() {
  const mysql = require('mysql2/promise');
  const env = process.env;
  const connection = await mysql.createConnection({
    host: env.KTC_IT_DB_HOST, port: Number(env.KTC_IT_DB_PORT || 3306),
    user: env.KTC_IT_DB_USER, password: env.KTC_IT_DB_PASSWORD || '',
    database: env.KTC_IT_DB_NAME, multipleStatements: true
  });
  try {
    const [tables] = await connection.query(
      'SELECT table_name AS name FROM information_schema.tables WHERE table_schema=?',
      [env.KTC_IT_DB_NAME]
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
    const migrations = fs.readdirSync(migrationDir)
      .filter((file) => /^\d{3}_.*\.sql$/.test(file) && Number(file.slice(0, 3)) >= 26 && !file.startsWith('062_'))
      .sort();
    for (const file of migrations) await h.applyMigration(connection, file, fs.readFileSync(path.join(migrationDir, file), 'utf8'));
    await ensureNotificationFixtureSchema(connection,env.KTC_IT_DB_NAME);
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
        [env.KTC_IT_DB_NAME, table]
      );
      if (exists) await connection.query(`TRUNCATE TABLE \`${table}\``);
    }
  } finally {
    await connection.end();
  }
}

test.before(async () => {
  if (!h.enabled) return;
  const { db } = await h.start({ initializeDatabase: initializeCanonicalDisposableDb });
  s.db = db;
  s.worker = await h.createUser(db, {
    username: 'MD-WORKER', role: 'worker', workerCode: 'MD-WORKER',
    processCodes: ['MAI', 'DO'], trainingPercent: 50
  });
  s.manager = await h.createUser(db, {
    username: 'md-manager', role: 'manager', processCodes: ['MAI', 'DO']
  });
  s.workerToken = (await h.loginWorker(s.worker.workerCode)).token;
  s.managerToken = (await h.loginManagement('md-manager', 'Passw0rd!x')).token;
  await h.createUser(db, { username: 'md-export-admin', role: 'admin', processCodes: [] });
  s.adminToken = (await h.loginManagement('md-export-admin', 'Passw0rd!x')).token;
  assert.ok(s.workerToken && s.managerToken && s.adminToken);
});

test.after(async () => { if (h.enabled) await h.stop(); });

for (const [processCode, shift] of [['MAI', 'A'], ['DO', 'B']]) {
  test(`${processCode}: HTTP submit -> pending DB -> approve preserves calculation inputs`, opts, async () => {
    const body = await h.manualReportBody(s.db, {
      processCode, workDate: h.vnDate(-1), shift,
      actualHours: 7, deductionHours: 1, ok: 700, ng: 0
    });
    const submitted = await h.submitReport(s.workerToken, body);
    assert.equal(submitted.status, 201, JSON.stringify(submitted.body));
    const tempId = submitted.body.id;
    assert.ok(tempId);

    const [pendingRows] = await s.db.query(
      'SELECT process_id,total_time,actual_time,deduction_time,standard_output,training_percent_snapshot,tt_ok,tt_ng,actual_output,status FROM production_reports_temp WHERE id=?',
      [tempId]
    );
    assert.equal(pendingRows.length, 1);
    const pending = pendingRows[0];
    assert.equal(Number(pending.process_id), Number(body.process_id));
    assert.equal(Number(pending.total_time), 8);
    assert.equal(Number(pending.actual_time), 7);
    assert.equal(Number(pending.deduction_time), 1);
    assert.equal(Number(pending.training_percent_snapshot), 50);
    assert.equal(Number(pending.tt_ok), 700);
    assert.equal(Number(pending.tt_ng), 0);
    assert.equal(Number(pending.actual_output), 700);
    assert.equal(pending.status, 'pending');

    const response = await h.request('POST', '/api/production-temp/approve-selected', {
      token: s.managerToken, body: { ids: [tempId] }
    });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const [approvedRows] = await s.db.query(
      'SELECT process_id,total_time,actual_time,deduction_time,standard_output,training_percent_snapshot,tt_ok,tt_ng,actual_output,status FROM production_reports WHERE source_temp_id=?',
      [tempId]
    );
    assert.equal(approvedRows.length, 1);
    const approved = approvedRows[0];
    for (const field of ['process_id','total_time','actual_time','deduction_time','standard_output','training_percent_snapshot','tt_ok','tt_ng','actual_output']) {
      assert.equal(String(approved[field]), String(pending[field]), `${processCode} ${field} changed at approval`);
    }
    assert.equal(approved.status, 'approved');
  });
}

test('MAI/DO monthly approved API returns ratio of totals using saved training plans', opts, async () => {
  const date = h.vnDate(-1);
  const response = await h.request('GET', `/api/production/?date_from=${date}&date_to=${date}&monthly_worker_summary=1`, {
    token: s.managerToken
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const summaries = response.body.mai_do_monthly_summary;
  assert.ok(Array.isArray(summaries));
  for (const code of ['MAI', 'DO']) {
    const row = summaries.find((item) => item.worker_id === s.worker.workerId && item.process_code === code);
    assert.ok(row, `${code} monthly summary missing`);
    assert.equal(row.actual_output, 700);
    assert.equal(row.planned_output, 3.5 * Number((await s.db.query(
      'SELECT standard_output FROM product_standards WHERE process_id=(SELECT id FROM processes WHERE process_code=?) AND status=\'active\' ORDER BY id LIMIT 1',
      [code]
    ))[0][0].standard_output));
    assert.ok(Number.isFinite(row.percent));
    assert.equal(row.report_count, 1);
  }
});

// Separate dates keep the original monthly fixture independent of lifecycle mutations.
for (const [code, shift, offset] of [['MAI','A',-3],['DO','B',-4]]) {
  test(code + ': pending edit, reject, resubmit and approved edit preserve identity and recompute totals', opts, async () => {
    const date = h.vnDate(offset);
    const body = await h.manualReportBody(s.db, {processCode:code, workDate:date, shift, actualHours:4, deductionHours:1, ok:100});
    const created = await h.submitReport(s.workerToken, body);
    assert.equal(created.status,201,JSON.stringify(created.body));
    const id = created.body.id;
    const detail = async () => {
      const response = await h.request('GET', '/api/production-temp/'+id, {token:s.workerToken});
      assert.equal(response.status,200,JSON.stringify(response.body));
      return response.body.data;
    };
    const edit = async (ok, hours, deduction) => {
      const before = await detail();
      const response = await h.request('PUT','/api/production-temp/'+id,{token:s.workerToken,body:{...body,tt_ok:ok,actual_output:ok,total_time:hours+deduction,actual_time:hours,deduction_time:deduction,deductions:body.deductions.map(d=>({...d,hours:deduction})),expected_updated_at:before.updated_at}});
      assert.equal(response.status,200,JSON.stringify(response.body));
      const after = await detail();
      assert.equal(Number(after.id),Number(id));
      assert.deepEqual([Number(after.tt_ok),Number(after.tt_ng),Number(after.actual_output),Number(after.actual_time),Number(after.deduction_time),Number(after.total_time),after.status],[ok,0,ok,hours,deduction,hours+deduction,'pending']);
      assert.equal(Number(after.training_percent_snapshot),50);
      assert.equal(Number(after.standard_output),Number(body.standard_output));
      return after;
    };
    await edit(90,3.5,0.5);
    const rejected=await h.request('POST','/api/production-temp/reject-selected',{token:s.managerToken,body:{ids:[id],reason:'Synthetic correction'}});
    assert.equal(rejected.status,200,JSON.stringify(rejected.body));
    assert.equal((await detail()).status,'rejected');
    const resubmitted=await edit(80,3,0.5);
    assert.equal(resubmitted.review_note ?? null,null);
    const approved=await h.request('POST','/api/production-temp/approve-selected',{token:s.managerToken,body:{ids:[id]}});
    assert.equal(approved.status,200,JSON.stringify(approved.body));
    const approvedId=approved.body.data.approved_ids[0];
    const [[before]]=await s.db.query('SELECT * FROM production_reports WHERE id=?',[approvedId]);
    const updated=await h.request('PUT','/api/production/'+approvedId,{token:s.managerToken,body:{...body,tt_ok:70,actual_output:70,total_time:3.5,actual_time:3,deduction_time:0.5,deductions:body.deductions.map(d=>({...d,hours:0.5})),expected_updated_at:before.updated_at,reason:'Synthetic approved correction'}});
    assert.equal(updated.status,200,JSON.stringify(updated.body));
    const [[after]]=await s.db.query('SELECT * FROM production_reports WHERE id=?',[approvedId]);
    assert.deepEqual([Number(after.source_temp_id),Number(after.tt_ok),Number(after.tt_ng),Number(after.actual_output),Number(after.actual_time),Number(after.deduction_time),Number(after.training_percent_snapshot)],[Number(id),70,0,70,3,0.5,50]);
    const summary=await h.request('GET','/api/production/?date_from='+date+'&date_to='+date+'&monthly_worker_summary=1',{token:s.managerToken});
    assert.equal(summary.status,200,JSON.stringify(summary.body));
    const row=summary.body.mai_do_monthly_summary.find(item=>item.worker_id===s.worker.workerId&&item.process_code===code);
    assert.ok(row);
    assert.equal(row.actual_output,70);
    assert.equal(row.planned_output,1.5*Number(body.standard_output));
    assert.equal(row.report_count,1);
    // The source temp still contains 0.5h. Approved edits must override it
    // even when the authoritative child collection is deliberately empty.
    const [[defect]] = await s.db.query("SELECT id FROM defect_types WHERE process_id=? AND status='active' ORDER BY id LIMIT 1",[body.process_id]);
    assert.ok(defect, code+' defect fixture');
    const exportRow = async () => {
      const response = await h.request('GET','/api/reports/export-excel/company-data?date='+date+'&process_codes='+code+'&fresh=1',{token:s.adminToken});
      assert.equal(response.status,200,JSON.stringify(response.body));
      const report=response.body.data.processes[code].reports.find(item=>Number(item.id)===Number(approvedId));
      assert.ok(report, 'approved row missing from Excel payload');
      return report;
    };
    const change = async (deduction, ng) => {
      const [[version]]=await s.db.query('SELECT updated_at FROM production_reports WHERE id=?',[approvedId]);
      const result=await h.request('PUT','/api/production/'+approvedId,{token:s.managerToken,body:{...body,tt_ok:70,tt_ng:ng,actual_output:70+ng,total_time:3+deduction,actual_time:3,deduction_time:deduction,deductions:deduction?[{...body.deductions[0],hours:deduction}]:[],defects:ng?[{defect_type_id:defect.id,quantity:ng}]:[],expected_updated_at:version.updated_at,reason:'Synthetic Excel parity correction'}});
      assert.equal(result.status,200,JSON.stringify(result.body));
      const exported=await exportRow();
      assert.deepEqual([Number(exported.tt_ok),Number(exported.tt_ng),Number(exported.actual_output),Number(exported.actual_time),Number(exported.deduction_time),Number(exported.total_time),Number(exported.training_percent),Number(exported.standard_output)],[70,ng,70+ng,3,deduction,3+deduction,50,Number(body.standard_output)]);
      assert.deepEqual(exported.deductions.map(d=>Number(d.hours)),deduction?[deduction]:[]);
      assert.deepEqual(exported.defects.map(d=>Number(d.quantity)),ng?[ng]:[]);
    };
    // Give the historical temp row NG as well, so clearing approved NG
    // proves that neither collection can be repopulated from temp.
    await s.db.query('INSERT INTO production_temp_defects (temp_report_id,defect_type_id,quantity) VALUES (?,?,?)',[id,defect.id,9]);
    await change(0.25,2);
    await change(0,0);

  });
}

test('approved MAI/DO date-range aggregate matches DB, dashboard and monthly API after edits',opts,async()=>{
 const from=h.vnDate(-5),to=h.vnDate(-1);
 for(const code of ['MAI','DO']){
  const [rows]=await s.db.query("SELECT r.* FROM production_reports r JOIN processes p ON p.id=r.process_id WHERE p.process_code=? AND r.worker_id=? AND r.work_date BETWEEN ? AND ? AND r.status='approved'",[code,s.worker.workerId,from,to]);
  assert.ok(rows.length>=2,code+' independent approved rows');
  const sum=key=>rows.reduce((n,row)=>n+Number(row[key]),0);
  const plan=rows.reduce((n,row)=>n+Number(row.actual_time)*Number(row.standard_output)*Number(row.training_percent_snapshot)/100,0);
  assert.ok(new Set(rows.map(row=>Number(row.actual_time))).size>=2);
  const response=await h.request('GET','/api/production/?date_from='+from+'&date_to='+to+'&monthly_worker_summary=1',{token:s.managerToken});
  assert.equal(response.status,200,JSON.stringify(response.body));
  const summaries=response.body.mai_do_monthly_summary.filter(row=>Number(row.worker_id)===s.worker.workerId&&row.process_code===code);
  assert.equal(summaries.reduce((n,row)=>n+row.report_count,0),rows.length);
  assert.equal(summaries.reduce((n,row)=>n+row.actual_output,0),sum('actual_output'));
  assert.ok(Math.abs(summaries.reduce((n,row)=>n+row.planned_output,0)-plan)<1e-6);
  for(const row of summaries)assert.ok(Math.abs(row.percent-row.actual_output/row.planned_output*100)<1e-6);
  const dashboard=await h.request('GET','/api/dashboard/summary?from='+from+'&to='+to+'&process_id='+rows[0].process_id,{token:s.managerToken});
  assert.equal(dashboard.status,200,JSON.stringify(dashboard.body));
  const data=dashboard.body.data;
  assert.equal(data.approved_count,rows.length);
  assert.equal(data.total_ok,sum('tt_ok'));assert.equal(data.total_ng,sum('tt_ng'));
  assert.ok(Math.abs(data.plan_summary[0].planned_quantity-plan)<1e-6);
  const worker=data.worker_summary.find(row=>row.worker_id===s.worker.workerId);
  assert.ok(worker);assert.equal(worker.actual_output,sum('actual_output'));
  assert.ok(Math.abs(worker.worker_hours-sum('actual_time'))<1e-6);
  assert.ok(Math.abs(worker.completion_percent-sum('actual_output')/plan*100)<1e-6);
 }
});


// Machine-mode acceptance: real HTTP, synthetic master data, isolated DB only.
// MAI returns to the same product on the same machine after a product change.
// DO retains its existing one-line policy; a second line is rejected.
for(const code of ['MAI','DO']){
 test(code+' MACHINE: dated standards, runs, retry, approval, edit and export parity',opts,async()=>{
  const date=h.vnDate(-8);
  const [[process]]=await s.db.query('SELECT id FROM processes WHERE process_code=?',[code]);
  const pid=process.id;
  const [[defect]]=await s.db.query("SELECT id FROM defect_types WHERE process_id=? AND status='active' ORDER BY id LIMIT 1",[pid]);
  const [[deduction]]=await s.db.query("SELECT id FROM deduction_types WHERE process_id=? AND status='active' ORDER BY id LIMIT 1",[pid]);
  assert.ok(defect&&deduction);
  const products=['X','Y'].map(x=>'RC-MD-'+code+'-'+x);
  const versions=new Map();
  for(const [i,product] of products.entries()){
   const historical=100+i*20;
   await s.db.query("INSERT INTO product_standards (process_id,work_type,product_code,standard_output,exclude_kqd_from_tt,status) VALUES (?,?,?,?,0,'active')",[pid,code,product,historical+50]);
   await s.db.query("INSERT INTO product_standard_versions (process_id,product_code,standard_output,exclude_kqd_from_tt,version_no,effective_from,effective_to,status) VALUES (?,?,?,0,1,?,?,'active'),(?,?,?,0,2,?,NULL,'active')",[pid,product,historical,h.vnDate(-30),h.vnDate(-5),pid,product,historical+50,h.vnDate(-4)]);
   const [[version]]=await s.db.query('SELECT id FROM product_standard_versions WHERE process_id=? AND product_code=? AND version_no=1',[pid,product]);
   versions.set(product,{id:Number(version.id),rate:historical});
  }
  const machines=['A','B'].map(x=>'RC-MD-'+code+'-'+x);
  for(const machine of machines)await s.db.query("INSERT INTO machines (process_id,machine_code,machine_name,status) VALUES (?,?,?,'active')",[pid,machine,machine]);
  const makeLine=(m,p,net,cut,ok,ng)=>({machine_code:m,product_code:p,actual_time_hours:net,machine_time_hours:net+cut,standard_output:999,ok_quantity:ok,ng_quantity:ng,actual_quantity:ok+ng,defects:[{defect_type_id:defect.id,quantity:ng}],deductions:[{deduction_type_id:deduction.id,hours:cut}]});
  const lines=[makeLine(machines[0],products[0],2,.25,90,10)];
  if(code==='MAI')lines.push(makeLine(machines[0],products[1],1,.25,50,5),makeLine(machines[0],products[0],1,.25,40,5),makeLine(machines[1],products[1],2,.5,100,10));
  const sum=(key)=>lines.reduce((n,l)=>n+Number(l[key]),0);
  const cut=lines.reduce((n,l)=>n+l.deductions[0].hours,0);
  const body={process_id:pid,work_date:date,shift:'A',operation_mode:'MACHINE',machine_no:machines[0],product_name:products[0],total_time:sum('machine_time_hours'),actual_time:sum('actual_time_hours'),deduction_time:cut,standard_output:100,tt_ok:sum('ok_quantity'),tt_ng:sum('ng_quantity'),actual_output:sum('actual_quantity'),defects:[{defect_type_id:defect.id,quantity:sum('ng_quantity')}],deductions:[{deduction_type_id:deduction.id,hours:cut}],machine_lines:lines,client_request_id:'rc-md-machine-'+code};
  if(code==='DO'){
   const bad={...body,client_request_id:body.client_request_id+'-bad',machine_lines:[lines[0],makeLine(machines[1],products[1],1,.25,30,5)]};
   const rejected=await h.submitReport(s.workerToken,bad);
   assert.equal(rejected.status,422,JSON.stringify(rejected.body));
  }
  const created=await h.submitReport(s.workerToken,body);
  assert.equal(created.status,201,JSON.stringify(created.body));
  const ids=created.body.ids.map(Number);
  assert.equal(ids.length,lines.length,'one saved report per run');
  const retry=await h.submitReport(s.workerToken,body);
  assert.ok([200,201].includes(retry.status),JSON.stringify(retry.body));
  assert.deepEqual(retry.body.ids.map(Number),ids);
  const inspect=async(table,fk,id,line)=>{
   const [rows]=await s.db.query('SELECT * FROM '+table+' WHERE '+fk+'=?',[id]);
   assert.equal(rows.length,1);
   const row=rows[0],v=versions.get(line.product_code);
   assert.equal(row.machine_code,line.machine_code);
   assert.equal(row.product_code,line.product_code);
   assert.equal(Number(row.standard_version_id),v.id);
   assert.equal(Number(row.standard_output),v.rate);
   assert.deepEqual([Number(row.machine_time_hours),Number(row.ok_quantity),Number(row.ng_quantity),Number(row.counted_output)],[line.machine_time_hours,line.ok_quantity,line.ng_quantity,line.actual_quantity]);
   assert.equal(Number(row.deduction_time_hours),line.deductions[0].hours);
  };
  for(const [i,id] of ids.entries()){
   await inspect('production_temp_machine_lines','temp_report_id',id,lines[i]);
   const [[row]]=await s.db.query('SELECT training_percent_snapshot,tt_ok,tt_ng,actual_output,deduction_time FROM production_reports_temp WHERE id=?',[id]);
   assert.deepEqual([Number(row.training_percent_snapshot),Number(row.tt_ok),Number(row.tt_ng),Number(row.actual_output),Number(row.deduction_time)],[50,lines[i].ok_quantity,lines[i].ng_quantity,lines[i].actual_quantity,lines[i].deductions[0].hours]);
  }
  const approval=await h.request('POST','/api/production-temp/approve-selected',{token:s.managerToken,body:{ids}});
  assert.equal(approval.status,200,JSON.stringify(approval.body));
  const approvedIds=[];
  for(const [i,id] of ids.entries()){
   const [[row]]=await s.db.query('SELECT * FROM production_reports WHERE source_temp_id=?',[id]);
   assert.ok(row);
   approvedIds.push(Number(row.id));
   await inspect('production_report_machine_lines','report_id',row.id,lines[i]);
   const edit=await h.request('PUT','/api/production/'+row.id,{token:s.managerToken,body:{note:'Machine acceptance edit',reason:'Synthetic machine review',expected_updated_at:row.updated_at}});
   assert.equal(edit.status,200,JSON.stringify(edit.body));
   await inspect('production_report_machine_lines','report_id',row.id,lines[i]);
  }
  // Verify the real Worker and Manager consumers for each MAI run, before
  // editing any quantities. Same-machine X/Y/X runs must remain distinct.
  if(code==='MAI'){
   const manager=await h.request('GET','/api/production?date_from='+date+'&date_to='+date+'&process_id='+pid+'&search='+s.worker.workerCode,{token:s.managerToken});
   assert.equal(manager.status,200,JSON.stringify(manager.body));
   assert.equal(manager.body.data.filter(r=>approvedIds.includes(Number(r.id))).length,4);
   for(const [i,id] of approvedIds.entries()){
    const line=lines[i], rate=versions.get(line.product_code).rate;
    const worker=await h.request('GET','/api/production/'+id,{token:s.workerToken});
    assert.equal(worker.status,200,JSON.stringify(worker.body));
    for(const row of [worker.body.data,manager.body.data.find(r=>Number(r.id)===id)]){
     assert.ok(row);
     assert.deepEqual(['total_time','actual_time','deduction_time','standard_output','training_percent_snapshot','tt_ok','tt_ng','actual_output'].map(k=>Number(row[k])),
      [line.machine_time_hours,line.actual_time_hours,line.deductions[0].hours,rate,50,line.ok_quantity,line.ng_quantity,line.actual_quantity]);
    }
    assert.equal(worker.body.data.machine_lines.length,1);
    assert.equal(worker.body.data.machine_lines[0].machine_code,line.machine_code);
    assert.equal(worker.body.data.machine_lines[0].product_code,line.product_code);
   }
   assert.equal(new Set(approvedIds).size,4);
  }
  // Quantity edit acceptance uses a real approved row and its persisted line ID.
  const reportId=approvedIds[0];
  const readState=async()=>{
   const [[report]]=await s.db.query('SELECT * FROM production_reports WHERE id=?',[reportId]);
   const [machineLines]=await s.db.query('SELECT * FROM production_report_machine_lines WHERE report_id=? ORDER BY sort_order,id',[reportId]);
   const [defects]=await s.db.query('SELECT * FROM production_report_defects WHERE report_id=? ORDER BY id',[reportId]);
   const [machineDefects]=await s.db.query('SELECT d.* FROM production_report_machine_defects d JOIN production_report_machine_lines l ON l.id=d.machine_line_id WHERE l.report_id=? ORDER BY d.id',[reportId]);
   const [[versions]]=await s.db.query("SELECT COUNT(*) n FROM report_versions WHERE report_type='approved' AND report_id=?",[reportId]);
   const [[audit]]=await s.db.query("SELECT COUNT(*) n FROM activity_logs WHERE entity_type='approved_report' AND entity_id=?",[String(reportId)]);
   return {report,machineLines,defects,machineDefects,versions:Number(versions.n),audit:Number(audit.n)};
  };
  const original=await readState();
  assert.equal(original.machineLines.length,1);
  const originalLine=original.machineLines[0];
  const patch=(state,ok,ng)=>({process_id:pid,reason:'Synthetic quantity correction',expected_updated_at:state.report.updated_at,machine_lines:[{id:Number(state.machineLines[0].id),ok_quantity:ok,ng_quantity:ng,actual_quantity:ok+ng,defects:ng?[{defect_type_id:defect.id,quantity:ng}]:[]}]});
  const editQuantity=(payload,token=s.managerToken)=>h.request('PUT','/api/production/'+reportId,{token,body:payload});
  const assertQuantity=(state,ok,ng)=>{
   assert.deepEqual(['tt_ok','tt_ng','actual_output'].map(k=>Number(state.report[k])),[ok,ng,ok+ng]);
   assert.equal(state.machineLines.length,1);
   const line=state.machineLines[0];
   assert.deepEqual(['ok_quantity','ng_quantity','counted_output'].map(k=>Number(line[k])),[ok,ng,ok+ng]);
   for(const k of ['machine_id','machine_code','product_code','standard_version_id','standard_output','machine_time_hours','deduction_time_hours','maximum_output'])assert.equal(String(line[k]),String(originalLine[k]),code+' preserved '+k);
   for(const k of ['standard_version_id','standard_output','actual_time','total_time','deduction_time','training_percent_snapshot'])assert.equal(String(state.report[k]),String(original.report[k]),code+' parent preserved '+k);
   assert.equal(state.defects.reduce((n,d)=>n+Number(d.quantity),0),ng);
   assert.equal(state.machineDefects.reduce((n,d)=>n+Number(d.quantity),0),ng);
  };
  const valid=patch(original,91,9);
  for(const invalid of [
   {...valid,machine_lines:[{...valid.machine_lines[0],actual_quantity:999}]},
   {...valid,machine_lines:[{...valid.machine_lines[0],id:2147483647}]},
   {...valid,machine_lines:[{...valid.machine_lines[0],defects:[]}]}
  ]){
   const result=await editQuantity(invalid);
   assert.equal(result.status,422,JSON.stringify(result.body));
   assert.deepEqual(await readState(),original,'invalid edit must not mutate persisted state');
  }
  const missingVersion=await editQuantity({...valid,expected_updated_at:undefined});
  assert.equal(missingVersion.status,428,JSON.stringify(missingVersion.body));
  assert.equal(missingVersion.body.code,'REPORT_VERSION_TOKEN_REQUIRED');
  assert.deepEqual(await readState(),original,'missing version must not mutate persisted state');
  const denied=await editQuantity(valid,s.workerToken);
  assert.equal(denied.status,403,JSON.stringify(denied.body));
  assert.deepEqual(await readState(),original);
  // Force a database failure after the parent UPDATE and pre-edit version
  // INSERT, at the child UPDATE. DDL is confined to this disposable fixture.
  const triggerName='rc_md_quantity_rollback_'+code.toLowerCase();
  assert.ok(h.enabled && globalThis.process.env.KTC_IT_DB_NAME,'disposable integration only');
  await s.db.query('CREATE TRIGGER '+triggerName+' BEFORE UPDATE ON production_report_machine_lines FOR EACH ROW BEGIN IF OLD.id = '+Number(originalLine.id)+' THEN SIGNAL SQLSTATE \'45000\' SET MESSAGE_TEXT = \'RC synthetic child write failure\'; END IF; END');
  try {
   const failed=await editQuantity(valid);
   assert.equal(failed.status,500,JSON.stringify(failed.body));
   assert.deepEqual(await readState(),original,'mid-transaction SQL failure must rollback parent, children, audit and versions');
  } finally {
   await s.db.query('DROP TRIGGER '+triggerName);
  }
  const changed=await editQuantity(valid);
  assert.equal(changed.status,200,JSON.stringify(changed.body));
  const changedState=await readState();
  assertQuantity(changedState,91,9);
  assert.equal(Number(changedState.machineLines[0].id),Number(originalLine.id),'quantity edit preserves persisted line identity');
  assert.equal(changedState.audit,original.audit+1);
  assert.equal(changedState.versions,original.versions+2);
  const stale=await editQuantity(valid);
  assert.equal(stale.status,409,JSON.stringify(stale.body));
  assert.deepEqual(await readState(),changedState);
  const race=await Promise.all([editQuantity(patch(changedState,92,8)),editQuantity(patch(changedState,93,7))]);
  assert.deepEqual(race.map(r=>r.status).sort((a,b)=>a-b),[200,409]);
  const winner=await readState(), winningOk=race[0].status===200?92:93;
  assertQuantity(winner,winningOk,100-winningOk);
  assert.equal(winner.audit,changedState.audit+1);
  assert.equal(winner.versions,changedState.versions+2);
  const target=Number(changed.body.version);
  assert.ok(Number.isSafeInteger(target)&&target>0);
  const restored=await h.request('POST','/api/production/'+reportId+'/versions/'+target+'/restore',{token:s.managerToken,body:{expected_updated_at:winner.report.updated_at,reason:'Synthetic quantity restore'}});
  assert.equal(restored.status,200,JSON.stringify(restored.body));
  const restoredState=await readState();
  assertQuantity(restoredState,91,9);
  assert.equal(restoredState.audit,winner.audit+1);
  assert.equal(restoredState.versions,winner.versions+2);
  const editedExport=await h.request('GET','/api/reports/export-excel/company-data?date='+date+'&process_codes='+code+'&fresh=1',{token:s.adminToken});
  assert.equal(editedExport.status,200,JSON.stringify(editedExport.body));
  const editedRow=editedExport.body.data.processes[code].reports.find(r=>Number(r.id)===reportId);
  assert.ok(editedRow);
  assert.deepEqual(['tt_ok','tt_ng','actual_output'].map(k=>Number(editedRow[k])),[91,9,100]);
  // Maintain the independent original aggregate oracle after exercising edits.
  const reset=await editQuantity(patch(restoredState,90,10));
  assert.equal(reset.status,200,JSON.stringify(reset.body));
  assertQuantity(await readState(),90,10);
  const summary=await h.request('GET','/api/production/?date_from='+date+'&date_to='+date+'&monthly_worker_summary=1',{token:s.managerToken});
  assert.equal(summary.status,200,JSON.stringify(summary.body));
  const row=summary.body.mai_do_monthly_summary.find(x=>x.process_code===code&&Number(x.worker_id)===s.worker.workerId);
  assert.ok(row);
  const plan=lines.reduce((n,l)=>n+l.actual_time_hours*versions.get(l.product_code).rate*.5,0);
  assert.equal(row.report_count,lines.length);
  assert.equal(row.actual_output,sum('actual_quantity'));
  assert.ok(Math.abs(row.planned_output-plan)<1e-6,'net hours and historical training plan: '+JSON.stringify(row));
  const dashboard=await h.request('GET','/api/dashboard/summary?from='+date+'&to='+date+'&process_id='+pid,{token:s.managerToken});
  assert.equal(dashboard.status,200,JSON.stringify(dashboard.body));
  assert.equal(dashboard.body.data.approved_count,lines.length);
  assert.equal(dashboard.body.data.total_ok,sum('ok_quantity'));
  assert.equal(dashboard.body.data.total_ng,sum('ng_quantity'));
  assert.ok(Math.abs(dashboard.body.data.plan_summary[0].planned_quantity-plan)<1e-6);
  const exported=await h.request('GET','/api/reports/export-excel/company-data?date='+date+'&process_codes='+code+'&fresh=1',{token:s.adminToken});
  assert.equal(exported.status,200,JSON.stringify(exported.body));
  const reports=exported.body.data.processes[code].reports.filter(r=>approvedIds.includes(Number(r.id)));
  assert.equal(reports.length,lines.length);
  assert.equal(reports.reduce((n,r)=>n+Number(r.actual_output),0),sum('actual_quantity'));
  assert.equal(reports.reduce((n,r)=>n+Number(r.deduction_time),0),cut);
  if(code==='MAI'){
   assert.equal(plan,330);
   assert.equal(row.actual_output,310);
   assert.ok(Math.abs(row.percent-310/330*100)<1e-6);
   assert.equal(row.score,20);
   const worker=dashboard.body.data.worker_summary.find(r=>Number(r.worker_id)===s.worker.workerId);
   assert.ok(worker);
   assert.equal(worker.actual_output,310);
   assert.equal(worker.planned_output,330);
   assert.equal(worker.worker_hours,6);
   assert.ok(Math.abs(worker.completion_percent-310/330*100)<1e-6);
   for(const [i,id] of approvedIds.entries()){
    const report=reports.find(r=>Number(r.id)===id),line=lines[i];
    assert.ok(report);
    assert.deepEqual(['total_time','actual_time','deduction_time','standard_output','training_percent_snapshot','tt_ok','tt_ng','actual_output'].map(k=>Number(report[k])),
     [line.machine_time_hours,line.actual_time_hours,line.deductions[0].hours,versions.get(line.product_code).rate,50,line.ok_quantity,line.ng_quantity,line.actual_quantity]);
   }
  }
 });
}
